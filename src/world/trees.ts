import {
  BufferAttribute,
  type Camera,
  Color,
  DataTexture,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  type PerspectiveCamera,
  ShaderMaterial,
  Sphere,
  SRGBColorSpace,
  Vector3,
} from 'three';
import { ATMO_GLSL, atmo } from './atmosphere.ts';
import type { SceneData } from './data.ts';
import { REACH, treeAtlas, VARIANTS, VIEWS } from './foliage.ts';

const CELL = 400;
interface Cell {
  geo: InstancedBufferGeometry | null;
  tree: Mesh | null;
  shadow: Mesh | null;
  n: number;
  sphere: Sphere;
}

const QUAD = new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, 1, 1, 0, -1, 1, 0]), 3);

const VERTEX = /* glsl */ `
  attribute vec4 iPos, iCol, iAux; uniform float uRange, uWide, uTall[${VIEWS}];
  varying vec3 vP, vR, vU, vV, vCol; varying vec2 vQ; varying vec4 vTile;
  // recorte do atlas: duas alturas de vista vizinhas e o peso entre elas
  void view(float el, float k) { float e = clamp(el / 1.5707963, 0.0, 1.0) * ${VIEWS - 1}.0, e0 = min(floor(e), ${VIEWS - 2}.0); vTile = vec4(e0, mod(k, ${VARIANTS}.0), e - e0, 0.0); }
  void main() {
    float d = distance(cameraPosition, iPos.xyz), lim = uRange * (1.0 - 0.6 * iAux.z), k = floor(iCol.w * 255.0 + 0.5), flip = k >= ${VARIANTS}.0 ? -1.0 : 1.0;
    float h = iPos.w * (1.0 - smoothstep(lim * 0.82, lim, d)) * (1.0 - smoothstep(uFade * 0.7, uFade, d)); vec3 c = iPos.xyz + vec3(0.0, h * 0.5, 0.0);
    vec2 q = ${REACH} * h * vec2(iAux.w * 0.5 + 0.8, 1.0); vCol = iCol.rgb;
    #ifdef SHADOW
    vec3 v = uSunDir;
    #else
    vec3 v = normalize(cameraPosition - c);
    #endif
    vV = v; vR = normalize(vec3(v.z, 0.0, -v.x) + vec3(1e-5, 0.0, 0.0)); vU = cross(v, vR); view(asin(clamp(v.y, 0.0, 1.0)), k);
    vec2 s = position.xy * vec2(uWide, max(uTall[int(vTile.x)], uTall[int(vTile.x) + 1])); vQ = vec2(s.x * flip, s.y); q *= s; // só a parte pintada
    vP = c + vR * q.x + vU * q.y; vR *= flip;
    #ifdef SHADOW
    // o retrato visto do sol, escorrido até o plano do chão
    vec2 g = iAux.xy * 2.0 - 1.0; vec3 n = vec3(g.x, sqrt(max(0.05, 1.0 - dot(g, g))), g.y); vP -= v * dot(vP - iPos.xyz, n) / max(dot(v, n), 0.16); vP += n * 0.5;
    #else
    vP += v * h * 0.3; // à frente da encosta atrás do tronco
    #endif
    gl_Position = h < 0.3 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(vP, 1.0);
  }`;
const SAMPLE = /* glsl */ `
  uniform sampler2D uAtlas; varying vec3 vP, vR, vU, vV, vCol; varying vec2 vQ; varying vec4 vTile;
  vec4 tree() {
    vec2 f = vec2(vQ.x, -vQ.y) * 0.5 + 0.5, k = vec2(${VIEWS}.0, ${VARIANTS}.0), dx = dFdx(f) / k, dy = dFdy(f) / k;
    return mix(textureGrad(uAtlas, (f + vTile.xy) / k, dx, dy), textureGrad(uAtlas, (f + vTile.xy + vec2(1.0, 0.0)) / k, dx, dy), vTile.z);
  }`;

/** Mata: cada árvore é um retrato pintado em foliage.ts, sempre de frente para a câmera e iluminado por pixel. */
export class Trees {
  readonly group = new Group();
  /** alcance em m; perto dele só restam 4 em cada 10 árvores */
  range = 2000;
  private readonly data: SceneData;
  private readonly cells = new Map<number, Cell>();
  private readonly atlas: DataTexture;
  private readonly tree: ShaderMaterial;
  private readonly shadow: ShaderMaterial;
  private readonly fr = new Frustum();
  private readonly m = new Matrix4();
  private readonly c = new Color();

  constructor(data: SceneData) {
    this.data = data;
    const { levels, wide, tall } = treeAtlas(data.def.treeKind, !!data.def.palms),
      t = new DataTexture(levels[0].data, levels[0].width, levels[0].height);
    t.mipmaps = levels as unknown as typeof t.mipmaps;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.anisotropy = 2;
    t.needsUpdate = true;
    this.atlas = t;
    const own = (fade: number) => ({
      ...atmo,
      uRange: { value: this.range },
      uAtlas: { value: t },
      uFade: { value: fade },
      uWide: { value: wide },
      uTall: { value: tall },
    });
    this.tree = new ShaderMaterial({
      uniforms: own(1e9),
      alphaToCoverage: true,
      vertexShader: 'uniform float uFade;\n' + VERTEX,
      fragmentShader: /* glsl */ `
        ${SAMPLE}
        ${ATMO_GLSL}
        void main() {
          vec4 t = tree(); float a = clamp((t.a - 0.5) / max(fwidth(t.a), 0.001) + 0.5, 0.0, 1.0); if (a < 0.1) discard;
          vec2 e = t.rg * 2.0 - 1.0; vec3 N = normalize(vR * e.x + vU * e.y + vV * sqrt(max(0.04, 1.0 - dot(e, e))));
          float wood = 1.0 - smoothstep(0.2, 0.28, t.b), mu = dot(N, uSunDir), sun = max(0.0, (mu + 0.3) / 1.3), thru = pow(max(0.0, dot(-vV, uSunDir)), 3.0) * 0.2;
          vec3 c = mix(vCol * (0.25 + 1.15 * t.b), vec3(0.13, 0.095, 0.065), wood);
          vec3 lit = c * (uSunCol * cloudLight(vP) * (sun * 0.72 + thru * (1.0 - wood)) * smoothstep(0.1, 0.75, t.b + wood * 0.4) + uAmbient * (0.55 + 0.4 * N.y) + landingLight(vP) * (0.1 + 0.6 * t.b * max(0.0, dot(N, vV))));
          gl_FragColor = vec4(aerial(lit, vP, cameraPosition), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.shadow = new ShaderMaterial({
      uniforms: own(650),
      defines: { SHADOW: '' },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
      side: 2,
      vertexShader: 'uniform float uFade; uniform vec3 uSunDir;\n' + VERTEX,
      fragmentShader: /* glsl */ `
        ${SAMPLE}
        ${ATMO_GLSL}
        void main() {
          float a = smoothstep(0.2, 0.8, tree().a) * 0.5 * cloudLight(vP) * smoothstep(0.03, 0.2, uSunDir.y) * (1.0 - 0.6 * uNight); if (a < 0.01) discard;
          gl_FragColor = vec4(0.0, 0.0, 0.0, a * (1.0 - smoothstep(350.0, 650.0, distance(cameraPosition, vP))));
        }`,
    });
  }

  /** Árvores de um quadrado do mapa, onde a foto é verde; sempre as mesmas. */
  private plant(ci: number, cj: number): Cell {
    const d = this.data,
      { trees, treeKind: kind, palms = 0 } = d.def,
      [maxL, minG, dens] = trees,
      S = kind === 'shrub' ? 12.5 : 11,
      tall = kind === 'conifer' ? 19 : kind === 'broad' ? 14 : 5,
      found: { k: number; x: number; z: number; h: number; c: [number, number, number]; v: number }[] = [],
      x0 = ci * CELL,
      z0 = cj * CELL;
    for (let j = Math.ceil(z0 / S); j * S < z0 + CELL; j++)
      for (let i = Math.ceil(x0 / S); i * S < x0 + CELL; i++) {
        const r = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1,
          r2 = (r * 977.3) % 1,
          r3 = (r * 3571.7) % 1,
          r4 = (r * 7919.3) % 1;
        if (r3 > dens) continue;
        const x = (i + r) * S,
          z = (j + r2) * S,
          [cr, cg, cb] = d.colorAt(x, z),
          L = (cr * 0.3 + cg * 0.55 + cb * 0.15) / 255;
        if (L > maxL * 2.6 || L < 0.03 || cg < minG * Math.max(cr, cb)) continue;
        if (d.isWater(x, z) || d.runwayAt(x, z, 130) || d.obstacle(x, z) > -Infinity) continue;
        const palm = r4 < palms,
          v = palm ? VARIANTS - 1 : Math.floor(r2 * (palms ? VARIANTS - 1 : VARIANTS));
        found.push({
          k: r4,
          x,
          z,
          h: tall * (palm ? 1.05 : 1) * (0.62 + 0.75 * r2 * r + 0.25 * r3),
          c: [cr, cg, cb],
          v: v + (r > 0.5 ? VARIANTS : 0),
        });
      }
    const n = found.length,
      mid = d.terrain(x0 + CELL / 2, z0 + CELL / 2);
    if (!n) return { geo: null, tree: null, shadow: null, n, sphere: new Sphere(new Vector3(x0, mid, z0), 1) };
    found.sort((a, b) => ((a.k * 613.7) % 1) - ((b.k * 613.7) % 1));
    const pos = new Float32Array(n * 4),
      col = new Uint8Array(n * 4),
      aux = new Uint8Array(n * 4),
      base = kind === 'conifer' ? [0.035, 0.075, 0.03] : kind === 'broad' ? [0.07, 0.125, 0.03] : [0.11, 0.115, 0.05];
    let lo = 1e9,
      hi = -1e9;
    found.forEach((t, i) => {
      const y = d.terrain(t.x, t.z),
        gx = (d.terrain(t.x - 6, t.z) - d.terrain(t.x + 6, t.z)) / 12,
        gz = (d.terrain(t.x, t.z - 6) - d.terrain(t.x, t.z + 6)) / 12,
        l = Math.hypot(gx, gz, 1);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
      pos.set([t.x, y - 0.3, t.z, t.h], i * 4);
      // cor da foto, puxada para o verde da espécie
      const c = this.c.setRGB(t.c[0] / 255, t.c[1] / 255, t.c[2] / 255, SRGBColorSpace),
        k = 0.68 + 0.3 * t.k,
        w = 0.75 + 0.5 * ((t.k * 91.7) % 1);
      col.set([...[c.r, c.g, c.b].map((q, a) => Math.min(255, (q * k + base[a] * w * 0.36) * 255)), t.v], i * 4);
      aux.set([(gx / l) * 127.5 + 127.5, (gz / l) * 127.5 + 127.5, (i / n) * 255, ((t.k * 37.3) % 1) * 255], i * 4);
    });
    const geo = new InstancedBufferGeometry();
    geo.setAttribute('position', QUAD);
    geo.setAttribute('iPos', new InstancedBufferAttribute(pos, 4));
    geo.setAttribute('iCol', new InstancedBufferAttribute(col, 4, true));
    geo.setAttribute('iAux', new InstancedBufferAttribute(aux, 4, true));
    const mesh = (m: ShaderMaterial, order: number) => {
      const q = new Mesh(geo, m);
      q.frustumCulled = q.matrixAutoUpdate = false;
      q.renderOrder = order;
      this.group.add(q);
      return q;
    };
    return {
      geo,
      tree: mesh(this.tree, 0),
      shadow: mesh(this.shadow, 1),
      n,
      sphere: new Sphere(new Vector3(x0 + CELL / 2, (lo + hi) / 2, z0 + CELL / 2), Math.hypot(CELL * 0.71, (hi - lo) / 2) + 25),
    };
  }

  update(cam: PerspectiveCamera) {
    const p = cam.position,
      R = this.range,
      agl = p.y - this.data.terrain(p.x, p.z);
    this.group.visible = agl < R;
    if (!this.group.visible) return;
    const ci = Math.floor(p.x / CELL),
      cj = Math.floor(p.z / CELL),
      w = Math.ceil(R / CELL),
      key = (i: number, j: number) => (i + 2048) * 4096 + j + 2048,
      // voando, no máximo uns 2 ms por quadro; ao chegar num lugar novo, tudo de uma vez
      until = this.cells.has(key(ci, cj)) ? performance.now() + 2 : Infinity;
    grow: for (let r = 0; r <= w; r++)
      for (let j = -r; j <= r; j++)
        for (let i = -r; i <= r; i += Math.abs(j) === r ? 1 : 2 * r || 1) {
          const k = key(ci + i, cj + j);
          if (this.cells.has(k) || Math.hypot(Math.max(0, Math.abs(i) - 1), Math.max(0, Math.abs(j) - 1)) * CELL > R) continue;
          this.cells.set(k, this.plant(ci + i, cj + j));
          if (performance.now() > until) break grow;
        }
    this.m.multiplyMatrices(cam.projectionMatrix, (cam as Camera).matrixWorldInverse);
    this.fr.setFromProjectionMatrix(this.m);
    this.tree.uniforms.uRange.value = this.shadow.uniforms.uRange.value = R;
    for (const [k, c] of this.cells) {
      if (Math.max(Math.abs(Math.floor(k / 4096) - 2048 - ci), Math.abs((k % 4096) - 2048 - cj)) > w + 1) {
        this.drop(c);
        this.cells.delete(k);
        continue;
      }
      if (!c.geo) continue;
      const d = Math.max(0, c.sphere.center.distanceTo(p) - c.sphere.radius);
      c.tree!.visible = d < R && this.fr.intersectsSphere(c.sphere);
      c.shadow!.visible = c.tree!.visible && d < 650;
      c.geo.instanceCount = Math.ceil(c.n * Math.min(1, (1 - d / R) / 0.6));
    }
  }
  private drop(c: Cell) {
    if (!c.geo) return;
    this.group.remove(c.tree!, c.shadow!);
    c.geo.deleteAttribute('position'); // o quadrado é de todas
    c.geo.dispose();
  }
  dispose() {
    for (const c of this.cells.values()) this.drop(c);
    this.cells.clear();
    this.tree.dispose();
    this.shadow.dispose();
    this.atlas.dispose();
  }
}
