import {
  ACESFilmicToneMapping,
  type BufferGeometry,
  DirectionalLight,
  EqualStencilFunc,
  Group,
  HemisphereLight,
  IncrementStencilOp,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Scene,
  type Texture,
  Vector3,
  WebGLRenderer,
  MeshStandardMaterial,
  TorusGeometry,
  type WebGLRenderTarget,
} from 'three';
import { Flight } from './sim/flight.ts';
import { SPECS, type AircraftId } from './sim/specs.ts';
import type { Gate } from './lessons.ts';
import { placeStart, type StartPlan, type Strip, stripOf, WX } from './start.ts';
import { buildAircraft, type AircraftModel } from './aircraft/models.ts';
import { atmo, setTime, type TimeId, withAtmosphere } from './world/atmosphere.ts';
import { Buildings } from './world/buildings.ts';
import { loadScene, type SceneData } from './world/data.ts';
import { detailTexture } from './world/noise.ts';
import { Airports, rioLandmarks } from './world/props.ts';
import { Trees } from './world/trees.ts';
import { SCENES, type SceneId } from './world/scenes.ts';
import { Clouds, envScene, skyDome } from './world/sky.ts';
import { Terrain } from './world/terrain.ts';
import { Traffic } from './world/traffic.ts';

export interface Setup extends StartPlan {
  scene: SceneId;
  time: TimeId;
  traffic: boolean;
}
export const CAMS = ['externa', 'cabine', 'asa', 'torre'] as const;
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);

export class Game {
  readonly renderer: WebGLRenderer;
  readonly camera = new PerspectiveCamera(58, 1, 1, 420000);
  scene = new Scene();
  flight: Flight | null = null;
  data: SceneData | null = null;
  model: AircraftModel | null = null;
  setup: Setup | null = null;
  private terrain: Terrain | null = null;
  private clouds: Clouds | null = null;
  private buildings: Buildings | null = null;
  private airports: Airports | null = null;
  private trees: Trees | null = null;
  private readonly sun = new DirectionalLight(0xffffff, 1);
  private readonly hemi = new HemisphereLight(0xffffff, 0xffffff, 1);
  private readonly sky = skyDome();
  private readonly noise: Texture = detailTexture();
  private env: WebGLRenderTarget | null = null;
  private shadow: { src: Mesh; m: Mesh }[] = [];
  private readonly shadowMat: MeshBasicMaterial;
  private readonly shadowGrp = new Group();
  traffic: Traffic | null = null;
  cam: (typeof CAMS)[number] = 'externa';
  private readonly cq = new Quaternion();
  private readonly camPos = new Vector3();
  private fly = new Vector3(1e9, 0, 0);
  private shake = 0;
  readonly mobile = matchMedia('(pointer: coarse)').matches;
  quality = 1;
  private ema = 16;
  private tuneT = 0;
  frame = { dt: 16, pr: 1 };
  private readonly rings = new Group();
  private readonly ringMat = new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5 });
  private readonly ringNext = new MeshBasicMaterial({ color: 0xffb52e });
  // prévia do menu
  private preview = new Scene();
  private pv: AircraftModel | null = null;
  private pvGrp = new Group();
  private pvId = '';
  private pvGround: Mesh<PlaneGeometry, MeshStandardMaterial>;
  private pvT = 0.6;

  constructor(canvas: HTMLCanvasElement) {
    const r = (this.renderer = new WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: 'high-performance' }));
    r.toneMapping = ACESFilmicToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = PCFShadowMap;
    r.info.autoReset = true;
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.setScalar(this.mobile ? 1024 : 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.shadowMat = new MeshBasicMaterial({
      color: 0x05070a,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      stencilWrite: true,
      stencilFunc: EqualStencilFunc,
      stencilRef: 0,
      stencilZPass: IncrementStencilOp,
      polygonOffset: true,
      polygonOffsetFactor: -6,
      polygonOffsetUnits: -30,
    });
    this.pvGround = new Mesh(
      new PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2),
      withAtmosphere(new MeshStandardMaterial({ color: 0x3a3d40, roughness: 0.75 })),
    );
    this.pvGround.receiveShadow = true;
    this.quality = this.mobile ? 0.75 : 1;
    this.applyQuality();
    addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize() {
    const w = innerWidth,
      h = innerHeight;
    this.camera.aspect = w / h;
    this.renderer.setSize(w, h, false);
    this.camera.updateProjectionMatrix();
  }
  private applyQuality() {
    const q = this.quality,
      max = Math.min(devicePixelRatio || 1, 2);
    this.frame.pr = Math.max(0.7, max * (0.5 + 0.5 * q));
    this.renderer.setPixelRatio((atmo.uPx.value = this.frame.pr));
    this.renderer.setSize(innerWidth, innerHeight, false);
    if (this.terrain) {
      this.terrain.detail = 1.7 + 0.8 * q;
      this.terrain.close = 560 * q;
    }
    if (this.buildings) {
      this.buildings.range = 5000 + 6000 * q;
      this.buildings.density = 0.5 + 0.5 * q;
    }
    if (this.trees) this.trees.range = 1200 + 1500 * q;
  }
  /** mantém ~60 quadros/s baixando ou subindo a qualidade aos poucos */
  private tune(dt: number) {
    const ms = Math.min(100, dt * 1000);
    this.ema += (ms - this.ema) * 0.05;
    this.frame.dt = this.ema;
    this.tuneT += dt;
    if (this.tuneT < 2.5) return;
    this.tuneT = 0;
    const q = this.quality;
    if (this.ema > 22 && q > 0) this.quality = Math.max(0, q - (this.ema > 33 ? 0.3 : 0.15));
    else if (this.ema < 17.5 && q < 1) this.quality = Math.min(1, q + 0.05);
    if (this.quality !== q) this.applyQuality();
  }

  private light(scene: Scene, time: TimeId, lat: number, ground: [number, number, number]) {
    const t = setTime(time, lat);
    this.renderer.toneMappingExposure = t.exposure;
    this.env?.dispose();
    const p = new PMREMGenerator(this.renderer);
    const es = envScene(ground);
    this.env = p.fromScene(es, 0, 0.1, 10);
    p.dispose();
    scene.environment = this.env.texture;
    scene.environmentIntensity = 0.85;
    this.sun.color.copy(atmo.uSunCol.value);
    this.sun.intensity = 1;
    this.hemi.color.copy(atmo.uAmbient.value);
    this.hemi.groundColor.setRGB(...ground).multiplyScalar(1.5);
    this.hemi.intensity = 0.55;
    scene.add(this.sun, this.sun.target, this.hemi, this.sky);
  }

  // ---------- menu ----------
  showPreview(id: AircraftId, time: TimeId, scene: SceneId) {
    atmo.uLampR.value = atmo.uShadeK.value.z = 0;
    const key = `${id}`;
    const def = SCENES[scene];
    const g = def.farColor;
    if (this.pvId !== key) {
      if (this.pv) {
        this.pvGrp.remove(this.pv.root);
        disposeTree(this.pv.root);
      }
      this.pvId = key;
      this.pv = buildAircraft(id);
      this.pvGrp.add(this.pv.root);
      const s = SPECS[id],
        f = new Flight(s, { height: () => 0, isWater: () => false, obstacle: () => -Infinity });
      f.placeOnGround(0, 0, 0);
      for (let i = 0; i < 400; i++) f.step(1 / 200);
      f.propRpm = 0;
      this.pvGrp.position.y = f.pos.y;
      this.pv.update(f, 0);
    }
    this.preview.add(this.pvGrp, this.pvGround);
    this.pvGround.material.color.setRGB(0.17 + g[0] * 0.5, 0.165 + g[1] * 0.5, 0.155 + g[2] * 0.5);
    this.light(this.preview, time, def.latitude, [0.12, 0.12, 0.12]);
  }
  /** Enquadra o avião dentro da área livre do menu (px), seja qual for a tela. */
  renderPreview(dt: number, area: { x0: number; y0: number; x1: number; y1: number }, dragYaw: number, dragPitch: number) {
    if (!this.pv) return;
    this.pvT += dt * 0.09;
    const s = this.pv.size,
      a = this.pvT + dragYaw,
      c = this.camera,
      aw = Math.max(80, area.x1 - area.x0),
      ah = Math.max(60, area.y1 - area.y0),
      pxm = innerHeight / (2 * Math.tan((17 * Math.PI) / 180)),
      d = s * Math.max(1.2, 0.5 + pxm * Math.max(0.88 / aw, 0.34 / ah)),
      offX = innerWidth / 2 - (area.x0 + area.x1) / 2,
      offY = innerHeight / 2 - (area.y0 + area.y1) / 2;
    atmo.uTime.value += dt;
    c.position.set(Math.sin(a) * d, s * 0.16 + 0.8 + Math.max(-0.1, dragPitch) * s * 0.9, -Math.cos(a) * d);
    c.near = 0.1;
    c.fov = 34;
    c.up.set(0, 1, 0);
    c.lookAt(0, this.pvGrp.position.y * 0.75, 0);
    c.setViewOffset(innerWidth, innerHeight, offX, offY, innerWidth, innerHeight);
    this.sunShadow(this.pvGrp.position, s);
    this.renderer.render(this.preview, c);
  }
  private sunShadow(p: Vector3, size: number) {
    const s = this.sun,
      c = s.shadow.camera,
      r = size * 0.72;
    s.position.copy(p).addScaledVector(atmo.uSunDir.value, size * 2.5);
    s.target.position.copy(p);
    s.target.updateMatrixWorld();
    if (c.right !== r) {
      c.left = c.bottom = -r;
      c.right = c.top = r;
      c.near = size * 0.8;
      c.far = size * 5;
      c.updateProjectionMatrix();
    }
  }

  // ---------- voo ----------
  async load(s: Setup, onProgress: (f: number) => void) {
    this.camera.clearViewOffset();
    const def = SCENES[s.scene];
    if (!this.data || this.data.def.id !== s.scene) {
      this.unloadWorld();
      const d = (this.data = await loadScene(
        def,
        Math.min(
          this.renderer.capabilities.maxTextureSize,
          this.mobile && (navigator as { deviceMemory?: number }).deviceMemory! <= 3 ? 2048 : 4096,
        ),
        f => onProgress(f * 0.85),
      ));
      this.terrain = new Terrain(d, this.noise);
      this.buildings = await Buildings.create(d);
      this.airports = new Airports(d, { value: this.noise });
      this.trees = new Trees(d);
      this.scene.add(this.terrain.mesh, this.airports.group, this.trees.group);
      if (this.buildings) this.scene.add(this.buildings.group);
      if (s.scene === 'rio') this.scene.add(rioLandmarks(d));
    }
    onProgress(0.9);
    this.light(this.scene, s.time, def.latitude, def.farColor);
    const w = WX[s.weather];
    if (this.clouds) {
      this.scene.remove(this.clouds.group);
      this.clouds.dispose();
    }
    this.clouds = new Clouds(w.cover * (this.mobile ? 0.7 : 1), w.base + (def.sea ? 0 : def.farHeight * 1.5 + 300));
    this.scene.add(this.clouds.group);
    if (this.model) {
      this.scene.remove(this.model.root);
      disposeTree(this.model.root);
    }
    this.model = buildAircraft(s.aircraft);
    this.scene.add(this.model.root);
    this.shadowGrp.clear();
    this.shadow = [];
    this.model.root.traverse(o => {
      const m = o as Mesh;
      if (!m.isMesh || m.userData.noShadow || (m.material as Material).transparent) return;
      const q = new Mesh(m.geometry as BufferGeometry, this.shadowMat);
      q.matrixAutoUpdate = q.matrixWorldAutoUpdate = false;
      q.frustumCulled = false;
      q.renderOrder = 3;
      this.shadow.push({ src: m, m: q });
      this.shadowGrp.add(q);
    });
    this.scene.add(this.shadowGrp);
    if (!s.traffic) this.dropTraffic();
    else if (!this.traffic) this.scene.add((this.traffic = new Traffic(this.data)).group);
    this.setup = s;
    this.applyQuality();
    this.reset();
    this.terrain!.update(this.camera);
    await this.renderer.compileAsync(this.scene, this.camera).catch(() => {});
    await this.warm();
    onProgress(1);
  }

  /** Desenha ainda na tela de carregamento e espera a GPU acabar: ela trabalha à parte, e o atraso cairia no começo do voo. */
  private async warm() {
    const gl = this.renderer.getContext() as WebGL2RenderingContext,
      end = performance.now() + 5000;
    for (let i = 0; i < 2; i++) {
      this.renderer.render(this.scene, this.camera);
      const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      if (!done) return;
      do await new Promise(ok => setTimeout(ok, 8));
      while (gl.getSyncParameter(done, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() < end);
      gl.deleteSync(done);
    }
  }

  reset() {
    const s = this.setup!,
      d = this.data!,
      f = (this.flight = new Flight(SPECS[s.aircraft], d));
    placeStart(f, s, d);
    this.traffic?.clear(f.pos);
    this.fly.set(1e9, 0, 0);
    this.wasIn = null;
    this.cq.copy(f.viewQ);
    this.shake = 0;
    // a câmera vai antes: a mata é plantada em volta dela, e isso não pode cair num quadro do voo
    this.place(0, true);
    this.trees?.update(this.camera);
  }

  update(dt: number, paused: boolean, look: { yaw: number; pitch: number; active: boolean; zoom: number }) {
    const f = this.flight!,
      m = this.model!;
    this.tune(dt);
    if (!paused) {
      f.update(dt);
      atmo.uTime.value += dt;
    }
    m.root.position.copy(f.viewPos);
    m.root.quaternion.copy(f.viewQ);
    m.update(f, paused ? 0 : dt);
    m.root.updateMatrixWorld(true);
    if (!look.active) {
      const k = damp(this.cam === 'cabine' ? 2.5 : 0.8, dt);
      look.yaw = Math.atan2(Math.sin(look.yaw), Math.cos(look.yaw));
      if (!paused && (f.tas > 15 || this.cam === 'cabine')) {
        look.yaw -= look.yaw * k;
        look.pitch -= look.pitch * k;
      }
    }
    this.lookState = look;
    this.place(dt, false);
    this.lamp(f, m.size);
    this.groundShadow(f);
    this.sunShadow(f.viewPos, m.size);
    this.terrain!.update(this.camera);
    this.clouds!.update(this.camera, dt);
    this.buildings?.update(this.camera);
    this.airports!.update(this.camera);
    this.trees!.update(this.camera);
    this.traffic?.update(paused ? 0 : dt, f, this.camera.position);
    this.renderer.render(this.scene, this.camera);
  }

  /** Cabeceira de partida/pouso escolhida, no sentido da pista. */
  strip(): Strip {
    return stripOf(this.setup!, this.data!);
  }
  setGates(gates: Gate[]) {
    for (const m of this.rings.children) (m as Mesh).geometry.dispose();
    this.rings.clear();
    this.scene.add(this.rings);
    for (const g of gates) {
      const m = new Mesh(new TorusGeometry(g.r, g.r * 0.05, 8, 48), this.ringMat);
      m.position.set(g.x, g.y, g.z);
      m.rotation.y = Math.atan2(g.dx, g.dz);
      this.rings.add(m);
    }
  }
  /** Destaca o próximo anel e esconde os que ficaram para trás. */
  markGate(n: number) {
    this.rings.children.forEach((m, i) => {
      m.visible = i >= n;
      (m as Mesh).material = i === n ? this.ringNext : this.ringMat;
    });
  }
  /** Os instrumentos do painel 3D estão à vista. */
  get panel() {
    return this.cam === 'cabine' && !!this.model?.cockpit && innerWidth > innerHeight;
  }
  /** Ponto do mundo na tela (px), ou a direção dele se estiver fora do quadro. */
  project(x: number, y: number, z: number): { x: number; y: number; off: boolean } {
    const v = new Vector3(x, y, z).applyMatrix4(this.camera.matrixWorldInverse),
      behind = v.z > -1;
    if (behind) v.set(v.x, 0, -1e-3 - Math.abs(v.z) * 0.05);
    v.applyMatrix4(this.camera.projectionMatrix);
    return {
      x: ((v.x + 1) * innerWidth) / 2,
      y: ((1 - v.y) * innerHeight) / 2,
      off: behind || Math.abs(v.x) > 0.95 || Math.abs(v.y) > 0.95,
    };
  }

  private wasIn: boolean | null = null;
  private lookState = { yaw: 0, pitch: 0, active: false, zoom: 1 };
  private place(dt: number, snap: boolean) {
    const f = this.flight!,
      m = this.model!,
      c = this.camera,
      L = this.lookState,
      s = m.size,
      port = innerHeight > innerWidth,
      Y = new Vector3(0, 1, 0),
      X = new Vector3(1, 0, 0);
    let fov = port ? 74 : 56,
      near = 0.5;
    const inside = this.cam === 'cabine';
    if (this.wasIn !== inside) {
      this.wasIn = inside;
      m.root.traverse(o => {
        if (o.userData.pilot || (o.userData.outside && o.parent === m.root)) o.visible = !inside;
      });
      m.cockpit?.show(inside);
    }
    if (!f.crashed)
      this.shake = Math.min(
        1,
        (f.stall > 0.3 && !f.onGround ? 0.5 : 0) + (f.onGround ? Math.min(0.35, f.tas / 200) : 0) + Math.max(0, f.nz - 5) * 0.06,
      );
    const sh = this.shake * (inside ? 0.012 : 0.02),
      t = f.time;
    if (this.cam === 'externa') {
      this.cq.slerp(f.viewQ, snap ? 1 : damp(f.onGround ? 6 : 4.2, dt));
      const d = s * (port ? 1.8 : 1.2) * L.zoom + 2 + Math.min(4, f.tas * 0.012) * (s / 12),
        q = this.cq.clone(),
        fw = new Vector3(0, 0, -1).applyQuaternion(q),
        flat = Math.atan2(fw.x, -fw.z);
      // câmera acompanha o avião, mas rola só em parte: mantém a noção de horizonte
      const lv = new Quaternion()
        .setFromAxisAngle(Y, -flat)
        .multiply(new Quaternion().setFromAxisAngle(X, Math.asin(Math.max(-1, Math.min(1, fw.y)))));
      const up = new Vector3(0, 1, 0).applyQuaternion(q);
      if (up.y > 0.15) q.slerp(lv, 0.62 * Math.min(1, (up.y - 0.15) * 2));
      const o = new Vector3(0, s * 0.27 + 0.6, d).applyAxisAngle(X, -L.pitch).applyAxisAngle(Y, L.yaw).applyQuaternion(q);
      this.camPos.copy(f.viewPos).add(o);
      const g = this.data!.height(this.camPos.x, this.camPos.z) + Math.min(1.6, s * 0.12);
      if (this.camPos.y < g) this.camPos.y = g;
      c.position.copy(this.camPos);
      c.up.copy(new Vector3(0, 1, 0).applyQuaternion(q));
      c.lookAt(new Vector3(0, s * (port ? 0.1 : 0.2), -s * 0.5 * Math.cos(L.yaw)).applyQuaternion(q).add(f.viewPos));
      fov += Math.min(8, f.tas * 0.02);
      near = Math.min(3, d * 0.25);
    } else if (inside) {
      c.position
        .set(...m.eye)
        .applyQuaternion(f.viewQ)
        .add(f.viewPos);
      c.quaternion
        .copy(f.viewQ)
        .multiply(new Quaternion().setFromAxisAngle(Y, L.yaw))
        .multiply(new Quaternion().setFromAxisAngle(X, L.pitch + (port ? 0 : (m.cockpit?.tilt ?? 0))));
      fov = (port ? 80 : m.cockpit ? 66 : 62) * Math.min(1.2, L.zoom);
      near = 0.15;
    } else if (this.cam === 'asa') {
      const p = m.tips[1];
      c.position
        .set(p[0] * 0.72, p[1] + s * 0.1, p[2] + s * 0.3)
        .applyQuaternion(f.viewQ)
        .add(f.viewPos);
      c.up.set(0, 1, 0).applyQuaternion(f.viewQ);
      c.quaternion
        .copy(f.viewQ)
        .multiply(new Quaternion().setFromAxisAngle(Y, 0.34 + L.yaw))
        .multiply(new Quaternion().setFromAxisAngle(X, -0.08 + L.pitch));
      fov = port ? 80 : 64;
      near = 0.3;
    } else {
      const dist = this.fly.distanceTo(f.viewPos),
        far = Math.max(260, f.tas * 5.5);
      if (dist > far) {
        const v = f.tas > 5 ? f.vel.clone().normalize() : new Vector3(0, 0, -1).applyQuaternion(f.viewQ);
        const side = new Vector3().crossVectors(v, Y).normalize();
        this.fly
          .copy(f.viewPos)
          .addScaledVector(v, far * 0.72)
          .addScaledVector(side, s * 2.2 * (Math.sin(t) > 0 ? 1 : -1));
        this.fly.y += s * 0.2;
        this.fly.y = Math.max(this.fly.y, this.data!.height(this.fly.x, this.fly.z) + 2.5, this.data!.obstacle(this.fly.x, this.fly.z) + 3);
      }
      c.position.copy(this.fly);
      c.up.set(0, 1, 0);
      c.lookAt(f.viewPos);
      const dd = c.position.distanceTo(f.viewPos);
      fov = Math.max(5, Math.min(62, Math.atan((s * 1.35) / dd) * 2 * 57.3 * (port ? 1.7 : 1))) * L.zoom;
      near = Math.max(0.5, Math.min(4, dd * 0.1));
    }
    if (sh) {
      c.position.x += Math.sin(t * 71) * sh * s * 0.1;
      c.position.y += Math.sin(t * 93 + 1) * sh * s * 0.1;
    }
    c.fov = Math.min(95, fov);
    c.near = near;
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
  }

  /** Farol de pouso: aceso no escuro com o trem baixado. */
  private lamp(f: Flight, size: number) {
    const on = atmo.uNight.value > 0.1 && f.gear > 0.9 && !f.crashed;
    atmo.uLampR.value = on ? 420 * atmo.uNight.value : 0;
    if (!on) return;
    atmo.uLampD.value.set(0, -0.09, -1).normalize().applyQuaternion(f.viewQ);
    atmo.uLampP.value
      .set(0, 0, -size * 0.3)
      .applyQuaternion(f.viewQ)
      .add(f.viewPos);
  }

  /** Sombra do avião projetada no plano do chão. */
  private groundShadow(f: Flight) {
    const L = atmo.uSunDir.value,
      d = this.data!,
      k = Math.min(f.agl, 400) / Math.max(L.y, 0.08),
      gx = f.viewPos.x - L.x * k,
      gz = f.viewPos.z - L.z * k,
      h = d.height(gx, gz),
      e = this.model!.size * 0.4;
    const on = f.agl < 260 && f.agl / Math.max(L.y, 0.08) < 900;
    this.shadowGrp.visible = on;
    if (!on) return;
    const n = new Vector3(d.height(gx - e, gz) - d.height(gx + e, gz), 2 * e, d.height(gx, gz - e) - d.height(gx, gz + e)).normalize(),
      D = n.x * gx + n.y * (h + 0.05) + n.z * gz,
      nl = n.dot(L);
    if (nl < 0.03) {
      this.shadowGrp.visible = false;
      return;
    }
    const P = new Matrix4().set(
      1 - (L.x * n.x) / nl,
      (-L.x * n.y) / nl,
      (-L.x * n.z) / nl,
      (L.x * D) / nl,
      (-L.y * n.x) / nl,
      1 - (L.y * n.y) / nl,
      (-L.y * n.z) / nl,
      (L.y * D) / nl,
      (-L.z * n.x) / nl,
      (-L.z * n.y) / nl,
      1 - (L.z * n.z) / nl,
      (L.z * D) / nl,
      0,
      0,
      0,
      1,
    );
    this.shadowMat.opacity = 0.56 * (1 - 0.45 * atmo.uNight.value) * Math.max(0, 1 - f.agl / 260);
    for (const s of this.shadow) {
      let v = true;
      for (let o = s.src as Mesh['parent']; o && v; o = o.parent) v = o.visible;
      s.m.visible = v;
      if (v) s.m.matrixWorld.multiplyMatrices(P, s.src.matrixWorld);
    }
  }

  private dropTraffic() {
    if (this.traffic) {
      this.scene.remove(this.traffic.group);
      this.traffic.dispose();
      this.traffic = null;
    }
  }
  private unloadWorld() {
    this.dropTraffic();
    for (const o of [...this.scene.children]) this.scene.remove(o);
    this.terrain?.dispose();
    this.buildings?.dispose();
    this.trees?.dispose();
    this.clouds?.dispose();
    if (this.airports) disposeTree(this.airports.group);
    this.data?.dispose();
    this.terrain = this.buildings = this.trees = this.clouds = this.airports = null;
    this.data = null;
    this.model = null;
  }
}

function disposeTree(g: Group) {
  g.traverse(o => {
    const m = o as Mesh;
    if (!m.geometry) return;
    m.geometry.dispose();
    for (const q of Array.isArray(m.material) ? m.material : [m.material]) {
      const s = q as MeshStandardMaterial;
      s.map?.dispose();
      s.roughnessMap?.dispose();
      s.dispose();
    }
  });
}
