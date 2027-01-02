import {
  BufferAttribute,
  Color,
  DataTexture,
  type Camera,
  Frustum,
  Box3,
  GLSL3,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Texture,
  Vector3,
  DynamicDrawUsage,
  Vector4,
} from 'three';
import { ATMO_GLSL, atmo } from './atmosphere.ts';
import { groundTexture } from './noise.ts';
import type { SceneData } from './data.ts';

// Relevo CDLOD (Strugar 2009): uma única grade instanciada por nó de quadtree, deslocada no vertex shader,
// com transição contínua entre níveis (sem "pulos" visíveis nem frestas).
const GRID = 32,
  LEVELS = 10,
  LEAF = 640,
  ROOT = LEAF * 2 ** LEVELS,
  MAX = 900;

export class Terrain {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly inst: InstancedBufferAttribute;
  private readonly data: SceneData;
  private readonly bounds = new Map<number, [number, number]>();
  private readonly fr = new Frustum();
  private readonly m = new Matrix4();
  private readonly box = new Box3();
  private readonly cam = new Vector3();
  /** multiplicador de distância de detalhe */
  detail = 2.3;
  nodes = 0;
  /** até onde o solo ganha textura própria, m (0 desliga) */
  set close(m: number) {
    this.mesh.material.uniforms.uClose.value = m;
  }

  constructor(data: SceneData, noise: Texture) {
    this.data = data;
    const g = new InstancedBufferGeometry(),
      N = GRID + 1,
      p = new Float32Array(N * N * 3),
      idx: number[] = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) p.set([x, 0, y], (y * N + x) * 3);
    for (let y = 0; y < GRID; y++)
      for (let x = 0; x < GRID; x++) {
        const a = y * N + x,
          b = a + 1,
          c = a + N,
          d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    g.setAttribute('position', new BufferAttribute(p, 3));
    g.setIndex(idx);
    this.inst = new InstancedBufferAttribute(new Float32Array(MAX * 4), 4);
    this.inst.setUsage(DynamicDrawUsage);
    g.setAttribute('node', this.inst);
    const d = data,
      blank = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    blank.needsUpdate = true;
    const mat = new ShaderMaterial({
      glslVersion: GLSL3,
      uniforms: {
        ...atmo,
        tH: { value: d.inner.texture() },
        tHo: { value: d.outer ? d.outer.texture() : blank },
        tN: { value: d.inner.normals() },
        tNo: { value: d.outer ? d.outer.normals() : blank },
        tC: { value: d.tex.inner },
        tCo: { value: d.tex.outer ?? blank },
        tW: { value: d.tex.water },
        tWo: { value: d.tex.waterOuter ?? blank },
        tD: { value: noise },
        uSize: { value: d.inner.size },
        uSizeO: { value: d.outer?.size ?? 1 },
        uOuter: { value: d.outer ? 1 : 0 },
        uDetail: { value: this.detail },
        uFarH: { value: d.def.farHeight },
        uFarC: { value: new Color().setRGB(...d.def.farColor) },
        uSeaC: { value: new Color().setRGB(...d.def.seaColor) },
        uFarSea: { value: d.def.sea ? 1 : 0 },
        uSand: { value: d.def.sand ? 1 : 0 },
        tM: { value: groundTexture() },
        tA: { value: d.tex.ground },
        uA: {
          value: [0, 1].map(i => {
            const w = d.ground.windows[i];
            return w ? new Vector4(w[0], w[1], w[2], i) : new Vector4(0, 0, 0, 0);
          }),
        },
        uAn: { value: d.ground.windows.length },
        tL: { value: d.tex.lights },
        uClose: { value: 560 },
      },
      vertexShader: /* glsl */ `
        in vec4 node; out vec3 vP;
        uniform highp sampler2D tH, tHo; uniform float uSize, uSizeO, uOuter, uFarH, uDetail;
        float bil(highp sampler2D t, vec2 uv) {
          ivec2 s = textureSize(t, 0); vec2 p = clamp(uv, 0.0, 1.0) * vec2(s - 1); ivec2 i = min(ivec2(p), s - 2); vec2 f = p - vec2(i);
          float a = texelFetch(t, i, 0).r, b = texelFetch(t, i + ivec2(1,0), 0).r, c = texelFetch(t, i + ivec2(0,1), 0).r, d = texelFetch(t, i + ivec2(1,1), 0).r;
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float H(vec2 p) {
          float e = max(abs(p.x), abs(p.y)), w = clamp((uSize * 0.5 - e) / 900.0, 0.0, 1.0), o = uFarH;
          if (uOuter > 0.5 && w < 1.0) o = mix(o, bil(tHo, p / uSizeO + 0.5), clamp((uSizeO * 0.5 - e) / 5000.0, 0.0, 1.0));
          return w > 0.0 ? mix(o, bil(tH, p / uSize + 0.5), w) : o;
        }
        void main() {
          float cell = node.z / ${GRID}.0; vec2 p = node.xy + position.xz * cell;
          float h = H(p), d = distance(cameraPosition, vec3(p.x, h, p.y)), R = node.z * uDetail;
          float k = clamp((d / R - 0.72) / 0.24, 0.0, 1.0);
          p -= fract(position.xz * 0.5) * 2.0 * cell * k;
          vP = vec3(p.x, H(p), p.y);
          gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        precision highp float; in vec3 vP; out vec4 outC;
        uniform sampler2D tN, tNo, tC, tCo, tW, tWo, tD; uniform float uSize, uSizeO, uOuter, uFarSea, uSand; uniform vec3 uFarC, uSeaC;
        uniform mediump sampler2DArray tM; uniform sampler2D tA, tL; uniform vec4 uA[2]; uniform float uAn, uClose;
        ${ATMO_GLSL}
        vec3 nrm(vec4 t) { vec2 n = (t.xy * 255.0 - 128.0) / 127.0; return vec3(n.x, sqrt(max(0.0, 1.0 - dot(n, n))), n.y); }
        #define gl_FragColor outC
        void main() {
          vec2 p = vP.xz; float e = max(abs(p.x), abs(p.y)), dist = distance(cameraPosition, vP);
          float wi = clamp((uSize * 0.5 - e) / 900.0, 0.0, 1.0), wo = uOuter * clamp((uSizeO * 0.5 - e) / 9000.0, 0.0, 1.0);
          // ruído deforma levemente a leitura: disfarça os pixels de 10 m vistos de perto
          vec4 n1 = texture(tD, p / 41.0), n2 = texture(tD, p / 9.0 + 0.37), n3 = texture(tD, p / 310.0);
          float near = exp(-dist / 1400.0), vnear = exp(-dist / 260.0);
          vec2 q = p + (n1.ba - 0.5) * 11.0 * near;
          vec3 c = uFarC, N = vec3(0.0, 1.0, 0.0); float wat = uFarSea * step(vP.y, 1.0);
          if (wo > 0.0) { vec2 u = q / uSizeO + 0.5; c = mix(c, texture(tCo, u).rgb, wo); N = mix(N, nrm(texture(tNo, u)), wo); wat = mix(wat, texture(tWo, u).r, wo); }
          if (wi > 0.0) { vec2 u = q / uSize + 0.5; c = mix(c, texture(tC, u).rgb, wi); N = mix(N, nrm(texture(tN, p / uSize + 0.5)), wi); wat = mix(wat, texture(tW, p / uSize + 0.5).r, wi); }
          N = normalize(N); vec3 V = (cameraPosition - vP) / dist;
          float lum = dot(c, vec3(0.3, 0.55, 0.15));
          // vegetação recebe relevo de copa; solo/rocha recebem granulação. De perto, o ruído recorta a divisa entre os dois, que na foto é um degradê de 10 m
          float cut = ((n1.b - 0.5) * 0.9 + (n2.a - 0.5) * 0.5) * vnear, vg = c.g / max(0.5 * (c.r + c.b), 0.004) + cut * 0.35;
          float veg = smoothstep(mix(0.95, 1.06, vnear), mix(1.25, 1.14, vnear), vg) * (1.0 - smoothstep(0.1, 0.3, lum));
          float gr = (n1.b - 0.5) * 0.9 * near + (n2.a - 0.5) * 0.8 * vnear + (n3.b - 0.5) * 0.22;
          c = c * (1.0 + gr * mix(0.75, 1.25, veg)) * 1.28 + 0.004; float snow = smoothstep(0.3, 0.8, lum); c = mix(c, vec3(dot(c, vec3(0.3333))) * vec3(0.97, 1.0, 1.04), 0.7 * snow * (1.0 - uSand)) * (1.0 - mix(0.46, 0.4, uSand) * snow); // neve não satura; areia mantém a cor
          // --- solo visto de perto: textura de grama, terra, areia ou rocha; a foto continua mandando na cor ---
          // cada leitura só acontece se aquele material aparece no pixel: rente ao chão este trecho cobre quase a tela toda
          vec2 px = dFdx(p), py = dFdy(p); float slope = 1.0 - N.y, close = 1.0 - smoothstep(uClose * 0.5, uClose + 1.0, dist); vec3 bump = vec3(0.0);
          if (close > 0.0) {
            float rock = smoothstep(0.16, 0.34, slope + cut * 0.12) * (1.0 - veg), pale = max(uSand * smoothstep(0.16, 0.3, lum), snow), soil = 1.0 - veg - rock; vec3 m = vec3(0.0); float sum = 0.0;
            if (veg > 0.08) { m += veg * textureGrad(tM, vec3(p / 5.3, 0.0), px / 5.3, py / 5.3).rgb; sum += veg; }
            if (soil > 0.08) { m += soil * textureGrad(tM, vec3(p / 7.1, pale > 0.5 ? 1.0 : 3.0), px / 7.1, py / 7.1).rgb; sum += soil; }
            if (rock > 0.08) { // dois planos fixos: girar o plano com a normal dava moiré longe do centro do mapa
              float ew = smoothstep(0.42, 0.58, abs(N.x) / (abs(N.x) + abs(N.z) + 1e-4)); vec3 r = vec3(0.0);
              if (ew < 1.0) r += (1.0 - ew) * textureGrad(tM, vec3(vec2(p.x, vP.y) / 19.0, 2.0), vec2(px.x, dFdx(vP.y)) / 19.0, vec2(py.x, dFdy(vP.y)) / 19.0).rgb;
              if (ew > 0.0) r += ew * textureGrad(tM, vec3(vec2(p.y, vP.y) / 19.0, 2.0), vec2(px.y, dFdx(vP.y)) / 19.0, vec2(py.y, dFdy(vP.y)) / 19.0).rgb;
              m += rock * r; sum += rock;
            }
            m /= max(sum, 0.01); c *= mix(1.0, 0.25 + 1.5 * m.b, close * mix(1.0, 0.45, pale)); bump = vec3(m.r - 0.5, 0.0, m.g - 0.5) * close * mix(0.9, 1.3, rock);
          }
          // --- pátios, táxis e ruas em volta dos aeroportos ---
          float paved = 0.0;
          for (int i = 0; i < 2; i++) {
            vec4 w = uA[i]; if (w.z < 1.0) break; vec2 l = (p - w.xy) / w.z + 0.5; if (l.x < 0.002 || l.y < 0.002 || l.x > 0.998 || l.y > 0.998) continue;
            vec2 at = vec2((l.x + w.w) / uAn, l.y), wide = textureLod(tA, at, 4.0).rg; if (max(wide.r, wide.g) < 0.003) continue; // nenhum piso a menos de 30 m
            vec2 k = vec2(1.0 / uAn, 1.0) / w.z, mk = textureGrad(tA, at, px * k, py * k).rg;
            float s = clamp((length(px) + length(py)) * 1024.0 / w.z, 0.1, 0.5), jag = (n2.b - 0.5) * 0.16 * vnear; mk = smoothstep(0.5 - s, 0.5 + s, mk + jag);
            float tone = mix(clamp(lum * 0.62, 0.075, 0.2), 0.07, step(mk.r, mk.g)); paved = max(mk.r, mk.g * 0.92) * smoothstep(0.0, 0.03, min(min(l.x, l.y), 1.0 - max(l.x, l.y)));
            vec3 asph = vec3(tone, tone * 0.99, tone * 0.96) * (0.78 + 0.28 * n2.a + 0.22 * n1.b);
            // na foto o piso claro vaza uns 20 m para a grama: ali vale a cor média dos arredores
            vec3 far = textureLod(tC, p / uSize + 0.5, 4.5).rgb * 1.15; float fl = dot(far, vec3(0.3, 0.55, 0.15)), cl = dot(c, vec3(0.3, 0.55, 0.15));
            c = mix(c, far * (0.65 + 0.7 * n2.a), smoothstep(0.02, 0.3, max(wide.r, wide.g)) * smoothstep(0.9, 1.5, cl / max(fl, 0.01)) * 0.85 * wi);
            c = mix(c, asph, paved); bump *= 1.0 - paved;
          }
          N = normalize(N + bump + vec3(n1.r - 0.5, 0.0, n1.g - 0.5) * near * mix(0.25, 0.9, veg) * (1.0 - paved));
          float ndl = max(dot(N, uSunDir), 0.0), cl = cloudLight(vP);
          // a foto já traz sombreamento próprio: suaviza o sol calculado para não escurecer duas vezes
          vec3 lit = c * (uSunCol * cl * mix(ndl, 0.55 * max(uSunDir.y, 0.12) + 0.45 * ndl, 0.35 * (1.0 - smoothstep(0.3, 0.7, lum))) * 0.72 + uAmbient * (0.72 + 0.28 * N.y) * (1.0 - 0.3 * snow)) + c * landingLight(vP) * max(dot(N, -uLampD) + 0.35, 0.0);
          // --- água ---
          float sea = smoothstep(0.45, 0.65, wat) * (1.0 - paved);
          if (sea > 0.0) {
            vec2 t = vec2(uTime, uTime * 0.7); float fl = 1.0 / (1.0 + dist / 900.0), fm = 1.0 / (1.0 + dist / 9000.0);
            vec2 w = (texture(tD, p / 23.0 + t * 0.045).rg - 0.5) * fl + (texture(tD, p.yx / 57.0 - t * 0.02).rg - 0.5) * fl
                   + (texture(tD, p / 290.0 + t * 0.006).rg - 0.5) * 0.8 * fm + (texture(tD, p.yx / 1700.0 - t * 0.0012).rg - 0.5) * 0.35;
            vec3 Nw = normalize(vec3(w.x * 0.42, 1.0, w.y * 0.42));
            float f = 0.02 + 0.98 * pow(1.0 - max(dot(Nw, V), 0.0), 5.0) * 0.78;
            vec3 R = reflect(-V, Nw); R.y = abs(R.y);
            vec3 body = mix(uSeaC, c * 0.9, 0.42) * (uSunCol * cl * max(uSunDir.y, 0.05) * 0.5 + uAmbient);
            float rough = mix(420.0, 70.0, clamp(dist / 12000.0, 0.0, 1.0)), sp = pow(max(dot(normalize(V + uSunDir), Nw), 0.0), rough);
            vec3 wc = mix(body, skyColor(R, cameraPosition.y), f) + uSunCol * cl * sp * (rough + 8.0) * 0.012 * (0.05 + f);
            lit = mix(lit, wc, sea);
          }
          // --- luzes das ruas: postes separados de perto, brilho contínuo de longe ---
          if (uNight > 0.0 && wi > 0.0) {
            float g = texture(tL, p / uSize + 0.5).r, st = g * g * 2.5, road = 0.0; st *= wi * (1.0 - 0.9 * sea);
            if (st > 0.004) {
              float w = length(px) + length(py), far = smoothstep(9.0, 42.0, w), glow = 0.0;
              if (far < 1.0) { vec2 q = p / 38.0, i = floor(q); for (int a = 0; a < 4; a++) { vec2 o = i + vec2(a & 1, a >> 1) - step(fract(q), vec2(0.5)) , h = fract(sin(vec2(dot(o, vec2(127.1, 311.7)), dot(o, vec2(269.5, 183.3)))) * 43758.5453); if (h.x * 0.9 > st) continue; vec2 v = (q - o - 0.25 - 0.5 * h) * 38.0; float r2 = dot(v, v); glow += 0.1 * exp(-r2 / 130.0) + 1.8 * min(1.0, 1.6 / w) * exp(-r2 / max(1.4, w * w * 0.8)); } }
              vec3 lamp = mix(vec3(1.0, 0.56, 0.2), vec3(1.0, 0.86, 0.66), smoothstep(0.35, 0.7, n3.b));
              lit += lamp * mix(glow, min(st, 1.4) * 0.075 * (0.3 + 1.4 * n1.b), far) * uNight * 0.85;
            }
          }
          outC = vec4(aerial(lit, vP, cameraPosition), 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
  }

  /** min/max de altura por nó, calculado sob demanda e guardado. */
  private range(level: number, x: number, z: number, size: number): [number, number] {
    const key = (level * 4096 + Math.round((x + ROOT / 2) / size)) * 4096 + Math.round((z + ROOT / 2) / size);
    let r = this.bounds.get(key);
    if (r) return r;
    let a = Infinity,
      b = -Infinity;
    const k = Math.min(24, Math.max(8, Math.round(size / 60)));
    for (let j = 0; j <= k; j++)
      for (let i = 0; i <= k; i++) {
        const h = this.data.terrain(x + (size * i) / k, z + (size * j) / k);
        if (h < a) a = h;
        if (h > b) b = h;
      }
    const pad = 20 + (b - a) * 0.25;
    r = [a - pad, b + pad];
    this.bounds.set(key, r);
    return r;
  }

  update(camera: Camera) {
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.fr.setFromProjectionMatrix(this.m);
    this.cam.setFromMatrixPosition(camera.matrixWorld);
    this.nodes = 0;
    this.mesh.material.uniforms.uDetail.value = this.detail;
    this.visit(LEVELS, -ROOT / 2, -ROOT / 2, ROOT);
    this.mesh.geometry.instanceCount = this.nodes;
    this.inst.clearUpdateRanges();
    this.inst.addUpdateRange(0, this.nodes * 4);
    this.inst.needsUpdate = true;
  }

  private visit(level: number, x: number, z: number, size: number) {
    const [lo, hi] = this.range(level, x, z, size);
    this.box.min.set(x, lo, z);
    this.box.max.set(x + size, hi, z + size);
    if (!this.fr.intersectsBox(this.box)) return;
    if (level > 0 && this.box.distanceToPoint(this.cam) < (size / 2) * this.detail) {
      const h = size / 2;
      this.visit(level - 1, x, z, h);
      this.visit(level - 1, x + h, z, h);
      this.visit(level - 1, x, z + h, h);
      this.visit(level - 1, x + h, z + h, h);
      return;
    }
    if (this.nodes >= MAX) return;
    this.inst.setXYZW(this.nodes++, x, z, size, level);
  }

  dispose() {
    this.mesh.geometry.dispose();
    for (const u of Object.values(this.mesh.material.uniforms)) if ((u.value as Texture)?.isTexture) (u.value as Texture).dispose();
    this.mesh.material.dispose();
  }
}
