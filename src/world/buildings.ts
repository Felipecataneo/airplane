import {
  BoxGeometry,
  type Camera,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Sphere,
  Vector3,
  BufferGeometry,
} from 'three';
import { ATMO_GLSL, atmo } from './atmosphere.ts';
import { gunzip, type SceneData } from './data.ts';

const TILES = 32;
interface Tile {
  mesh: Mesh<InstancedBufferGeometry>;
  n: number;
  sphere: Sphere;
}

/** Cidade: caixas orientadas vindas de dados reais, instanciadas por ladrilho. Os menores somem com a distância. */
export class Buildings {
  readonly group = new Group();
  private tiles: Tile[] = [];
  private readonly fr = new Frustum();
  private readonly m = new Matrix4();
  private readonly v = new Vector3();
  range = 9000;
  density = 1;
  drawn = 0;

  static async create(data: SceneData): Promise<Buildings | null> {
    if (!data.buildingsRaw || !data.meta.buildings) return null;
    return new Buildings(data, await gunzip(data.buildingsRaw), data.meta.buildings);
  }

  private constructor(data: SceneData, buf: ArrayBuffer, n: number) {
    const size = data.inner.size,
      X = new Uint16Array(buf, 0, n),
      Y = new Uint16Array(buf, n * 2, n),
      W = new Uint8Array(buf, n * 4, n),
      L = new Uint8Array(buf, n * 5, n),
      A = new Uint8Array(buf, n * 6, n),
      H = new Uint8Array(buf, n * 7, n);
    const pos = new Float32Array(n * 4),
      dim = new Uint8Array(n * 4);
    const cells = new Map<number, number[]>(),
      C = 160;
    for (let i = 0; i < n; i++) {
      const x = (X[i] / 65535 - 0.5) * size,
        z = (Y[i] / 65535 - 0.5) * size;
      let h = H[i];
      // nada de prédio (dado errado) em cima da pista
      if (data.runwayAt(x, z, 30)) h = 0;
      const y = data.terrain(x, z);
      pos.set([x, y, z, h], i * 4);
      dim.set([W[i], L[i], A[i], (i * 73) & 255], i * 4);
      if (h > 0) {
        const k = Math.floor(x / C) * 4096 + Math.floor(z / C);
        const c = cells.get(k);
        if (c) c.push(i);
        else cells.set(k, [i]);
      }
    }
    data.obstacleAt = (x, z) => {
      let top = -Infinity;
      const ci = Math.floor(x / C),
        cj = Math.floor(z / C);
      for (let a = -1; a <= 1; a++)
        for (let b = -1; b <= 1; b++)
          for (const i of cells.get((ci + a) * 4096 + cj + b) ?? []) {
            const t = pos[i * 4 + 1] + pos[i * 4 + 3];
            if (t <= top) continue;
            const dx = x - pos[i * 4],
              dz = z - pos[i * 4 + 2],
              an = (A[i] / 256) * Math.PI,
              c = Math.cos(an),
              s = Math.sin(an);
            // ângulo medido com norte para cima: z local é invertido
            if (Math.abs(dx * c - dz * s) < W[i] / 2 && Math.abs(dx * s + dz * c) < L[i] / 2) top = t;
          }
      return top;
    };

    const box = new BoxGeometry(1, 1, 1);
    box.translate(0, 0.5, 0);
    // remove a face de baixo (índices 18..23 do BoxGeometry)
    const ix = Array.from(box.index!.array);
    ix.splice(18, 6);
    const mat = new ShaderMaterial({
      uniforms: { ...atmo, uRange: { value: this.range } },
      vertexShader: /* glsl */ `
        attribute vec4 iPos; attribute vec4 iDim; uniform float uRange; varying vec3 vP, vN; varying vec2 vF; varying float vSeed, vH;
        void main() {
          vec2 wl = iDim.xy * 255.0; float a = iDim.z * 255.0 / 256.0 * 3.14159265, c = cos(a), s = sin(a), h = iPos.w;
          float d = distance(cameraPosition.xz, iPos.xz), big = clamp((wl.x * wl.y * 0.002 + h * 0.022), 0.12, 1.0);
          float lim = uRange * big; h *= 1.0 - smoothstep(lim * 0.8, lim, d);
          vec3 l = vec3(position.x * wl.x, position.y * (h + 4.0) - 4.0, position.z * wl.y);
          vP = vec3(iPos.x + l.x * c + l.z * s, iPos.y + l.y, iPos.z - l.x * s + l.z * c);
          vN = vec3(normal.x * c + normal.z * s, normal.y, -normal.x * s + normal.z * c);
          vF = vec2(abs(normal.x) > 0.5 ? l.z : l.x, l.y); if (normal.y > 0.5) vF = l.xz;
          vSeed = iDim.w; vH = iPos.w;
          gl_Position = h < 0.5 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vP, vN; varying vec2 vF; varying float vSeed, vH;
        ${ATMO_GLSL}
        float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); }
        void main() {
          float dist = distance(cameraPosition, vP), s = floor(vSeed * 255.0 + 0.5); // sem arredondar, a interpolação varia na última casa e o sorteio vira chuvisco
          vec3 N = normalize(vN), V = (cameraPosition - vP) / dist;
          float warm = h1(s), lum = 0.34 + 0.3 * h1(s + 3.0);
          vec3 wall = mix(vec3(1.0, 0.96, 0.9), mix(vec3(1.0, 0.86, 0.68), vec3(0.86, 0.9, 0.95), step(0.6, warm)), h1(s + 7.0)) * lum, c; vec3 spec = vec3(0.0), glow = vec3(0.0);
          if (N.y > 0.5) {
            vec3 tile = vec3(0.40, 0.19, 0.11) * (0.7 + 0.5 * h1(s + 5.0)), slab = vec3(0.34, 0.33, 0.31) * (0.6 + 0.7 * h1(s + 9.0));
            c = vH < 9.5 && warm < 0.72 ? tile : slab;
          } else {
            float fl = 3.1, bay = 2.4 + 1.8 * h1(s + 1.0), px = fwidth(vF.y) + fwidth(vF.x), k = 1.0 - smoothstep(0.5, 1.6, px);
            vec2 g = vec2(fract(vF.x / bay), fract(vF.y / fl)); float band = step(0.66, h1(s + 11.0));
            float win = (band > 0.5 ? 1.0 : step(0.2, g.x) * step(g.x, 0.8)) * step(0.3, g.y) * step(g.y, 0.82) * step(0.5, vF.y);
            win = mix(band > 0.5 ? 0.5 : 0.31, win, k);
            vec3 glass = vec3(0.05, 0.065, 0.08); c = mix(wall, glass, win * 0.88);
            vec3 R = reflect(-V, N); spec = skyColor(vec3(R.x, abs(R.y), R.z), vP.y) * win * (0.08 + 0.6 * pow(1.0 - max(dot(N, V), 0.0), 4.0));
            if (uNight > 0.0) { // janelas acesas: algumas, em tons diferentes; de longe, a média delas
              float id = h1(floor(vF.x / bay) * 7.13 + floor(vF.y / fl) * 31.7 + s * 3.1), use = 0.04 + 0.34 * h1(s + 17.0) * h1(s + 23.0), grp = h1(floor(vF.x / bay / 3.0) * 5.7 + floor(vF.y / fl / 2.0) * 17.9 + s * 1.7);
              float on = mix(step(1.0 - use, grp) * 0.8 * (1.0 - smoothstep(5.0, 12.0, px)) + use * smoothstep(5.0, 12.0, px), step(1.0 - use, id), k);
              glow = mix(vec3(1.0, 0.62, 0.3), vec3(0.9, 0.95, 1.0), step(0.72, h1(id * 53.0 + s))) * win * on * (0.45 + 0.6 * h1(id * 11.0)) * uNight; spec *= 1.0 - 0.7 * uNight;
            }
            c *= mix(0.62, 1.0, clamp(vF.y / 9.0, 0.0, 1.0));
          }
          vec3 lit = c * (uSunCol * cloudLight(vP) * max(dot(N, uSunDir), 0.0) * 0.72 + uAmbient * (0.62 + 0.3 * N.y) + landingLight(vP) + vec3(0.07, 0.045, 0.02) * uNight * exp(-max(vF.y, 0.0) / 9.0) * (1.0 - N.y)) + spec + glow;
          gl_FragColor = vec4(aerial(lit, vP, cameraPosition), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const s = size / TILES,
      tileOf = (i: number) =>
        Math.min(TILES - 1, Math.floor((Y[i] / 65536) * TILES)) * TILES + Math.min(TILES - 1, Math.floor((X[i] / 65536) * TILES));
    for (let a = 0; a < n;) {
      const t = tileOf(a);
      let b = a;
      while (b < n && tileOf(b) === t) b++;
      const g = new InstancedBufferGeometry();
      g.index = null;
      g.setIndex(ix);
      g.setAttribute('position', box.getAttribute('position'));
      g.setAttribute('normal', box.getAttribute('normal'));
      g.setAttribute('iPos', new InstancedBufferAttribute(pos.subarray(a * 4, b * 4), 4));
      g.setAttribute('iDim', new InstancedBufferAttribute(dim.subarray(a * 4, b * 4), 4, true));
      const mesh = new Mesh(g, mat);
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      const cx = ((t % TILES) + 0.5) * s - size / 2,
        cz = (Math.floor(t / TILES) + 0.5) * s - size / 2;
      this.tiles.push({ mesh, n: b - a, sphere: new Sphere(new Vector3(cx, data.terrain(cx, cz), cz), s * 0.75 + 150) });
      a = b;
    }
  }

  update(cam: Camera) {
    this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this.fr.setFromProjectionMatrix(this.m);
    this.v.setFromMatrixPosition(cam.matrixWorld);
    this.drawn = 0;
    for (const t of this.tiles) {
      const d = Math.max(0, t.sphere.center.distanceTo(this.v) - t.sphere.radius);
      t.mesh.visible = d < this.range && this.fr.intersectsSphere(t.sphere);
      if (!t.mesh.visible) continue;
      (t.mesh.material as unknown as ShaderMaterial).uniforms.uRange.value = this.range;
      const f = d < this.range * 0.1 ? 1 : Math.max(0.05, Math.min(1, (this.range * 0.16) / d)); // instâncias ordenadas da maior p/ a menor
      t.mesh.geometry.instanceCount = Math.ceil(t.n * f * this.density);
      this.drawn += t.mesh.geometry.instanceCount;
    }
  }
  dispose() {
    const g = this.group.children as Mesh<BufferGeometry, ShaderMaterial>[];
    g[0]?.material.dispose();
    g.forEach(m => m.geometry.dispose());
    this.tiles = [];
  }
}
