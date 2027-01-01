import {
  BackSide,
  BufferAttribute,
  type Camera,
  DataTexture,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  RedFormat,
  RepeatWrapping,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from 'three';
import { ATMO_GLSL, atmo } from './atmosphere.ts';
import { puffTexture } from './noise.ts';

export function skyDome(): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    depthTest: false,
    uniforms: { ...atmo },
    vertexShader: `varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */ `varying vec3 vD; ${ATMO_GLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      float h3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
      // uma estrela por célula, em poucas células; brilho com a distribuição do céu de verdade (muitas fracas, raras fortes)
      vec3 stars(vec3 d, float px) {
        vec3 q = d * 150.0, i = floor(q); float r = h3(i); if (r < 0.94) return vec3(0.0);
        vec3 s = normalize(i + 0.25 + 0.5 * vec3(h3(i + 7.0), h3(i + 13.0), h3(i + 29.0))); float m = pow(h3(i + 3.0), 9.0), w = max(px * (0.6 + 0.5 * m), 0.0005 + m * 0.0008);
        float tw = 0.85 + 0.15 * sin(uTime * (3.0 + 5.0 * r) + r * 900.0); return mix(vec3(0.7, 0.82, 1.0), vec3(1.0, 0.86, 0.68), h3(i + 41.0)) * (0.025 + 1.3 * m) * tw * smoothstep(w, w * 0.25, length(d - s));
      }
      void main() {
        vec3 d = normalize(vD); vec3 c = skyColor(vec3(d.x, max(d.y, 0.0), d.z), cameraPosition.y);
        if (uNight > 0.5 && d.y > 0.0) {
          float band = dot(d, normalize(vec3(0.62, 0.35, -0.7))), g = vn(d.xz * 5.0 + d.y * 3.0) * 0.6 + vn(d.zx * 13.0 - d.y * 7.0) * 0.4; // Via Láctea
          c += (stars(d, length(fwidth(d))) + vec3(0.016, 0.018, 0.026) * exp(-band * band * 26.0) * smoothstep(0.25, 0.85, g)) * smoothstep(0.01, 0.3, d.y);
        }
        // cirros altos
        if (d.y > 0.02) { vec2 p = d.xz / (d.y + 0.12) * 2.2; p = vec2(p.x * 0.45 + p.y * 0.2, p.y * 1.5 - p.x * 0.3);
          float n = vn(p) * 0.5 + vn(p * 2.3 + 7.0) * 0.28 + vn(p * 5.1) * 0.15 + vn(p * 11.0) * 0.07;
          float a = smoothstep(0.5, 0.86, n) * smoothstep(0.02, 0.25, d.y) * 0.5; c = mix(c, (uSunCol * 0.24 + uAmbient * 0.45), a); }
        float mu = dot(d, uSunDir); float disc = smoothstep(0.99994, 0.99997, mu), sea = uNight > 0.5 ? 0.62 + 0.38 * smoothstep(0.35, 0.6, vn(d.xz * 260.0) * 0.6 + vn(d.xy * 610.0) * 0.4) : 1.0;
        c = mix(c, uSunCol * 9.0 * sea, disc * step(0.5, uNight)) + uSunCol * (disc * 30.0 * step(uNight, 0.5) + 0.9 * pow(max(mu, 0.0), 3000.0)) * step(0.0, d.y);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new Mesh(new SphereGeometry(1, 48, 32), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}

/** Cena mínima só com o céu, usada para gerar o reflexo (PMREM) dos aviões. */
export function envScene(ground: [number, number, number]): Scene {
  const s = new Scene(),
    d = skyDome(),
    m = d.material as ShaderMaterial;
  m.fragmentShader = `varying vec3 vD; ${ATMO_GLSL} void main() { vec3 d = normalize(vD); vec3 c = d.y > 0.0 ? skyColor(d, 0.0) : mix(uHorizon * 0.7, vec3(${ground.map(v => v.toFixed(4)).join(',')}) * (uAmbient + uSunCol * uSunDir.y * 0.5), smoothstep(0.0, -0.25, d.y)); gl_FragColor = vec4(c, 1.0); }`;
  s.add(d);
  return s;
}

const SPAN = 46000;
/** Cúmulos: aglomerados de tufos iluminados como volume, com sombra de uns nos outros e no chão. O campo se repete em torno da câmera. */
export class Clouds {
  readonly group = new Group();
  private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly puffs: { x: number; y: number; z: number; s: number; r: number; b: number; l: number; k: number }[] = [];
  private readonly a: InstancedBufferAttribute;
  private readonly c: InstancedBufferAttribute;
  private last = new Vector3(1e9, 0, 0);
  private readonly v = new Vector3();
  private readonly order: { i: number; d: number; x: number; z: number }[];
  private timer = 0;

  constructor(cover: number, base: number, seed = 5) {
    let s = seed * 7919 + 1;
    const rnd = () => {
      s = (s * 16807) % 2147483647;
      return s / 2147483647;
    };
    const n = Math.round(95 * cover),
      L = atmo.uSunDir.value;
    for (let i = 0; i < n; i++) {
      const cx = (rnd() - 0.5) * SPAN,
        cz = (rnd() - 0.5) * SPAN,
        w = 260 + rnd() * rnd() * 1100,
        k = 7 + Math.round(w / 95),
        y0 = base + rnd() * 160,
        ang = rnd() * 3,
        el = 0.55 + rnd() * 0.45,
        from = this.puffs.length;
      const add = (px: number, pz: number, y: number, size: number, b: number) => {
        this.puffs.push({
          x: cx + px * Math.cos(ang) - pz * Math.sin(ang),
          z: cz + px * Math.sin(ang) + pz * Math.cos(ang),
          y,
          s: size,
          r: rnd() * 6.283,
          b: Math.min(1, b),
          l: 1,
          k: Math.floor(rnd() * 4),
        });
      };
      for (let j = 0; j < k; j++) {
        const t = rnd() * 6.283,
          r = Math.sqrt(rnd()) * w,
          h = 1 - r / w,
          px = Math.cos(t) * r,
          pz = Math.sin(t) * r * el,
          top = h * w * (0.35 + rnd() * 0.5),
          size = w * (0.34 + 0.34 * h * (0.6 + rnd() * 0.6)),
          y = y0 + size * 0.5 + top * 0.55;
        add(px, pz, y, size, 0.25 + (top * 0.55 + size * 0.3) / (w * 0.62));
        // brotos pequenos na casca de cima: quebram o contorno liso e quase não custam área de tela
        for (let q = 0; q < 2; q++) {
          const a = rnd() * 6.283,
            v = 0.15 + rnd() * 0.75,
            c = Math.sqrt(1 - v * v) * size * 0.62,
            z = size * (0.24 + rnd() * 0.16);
          add(px + Math.cos(a) * c, pz + Math.sin(a) * c, y + v * size * 0.5, z, 0.3 + (y + v * size * 0.5 - y0) / (w * 0.9));
        }
      }
      // luz que chega a cada tufo depois de atravessar os vizinhos no caminho do sol
      for (let a = from; a < this.puffs.length; a++) {
        const p = this.puffs[a];
        let depth = 0;
        for (let b = from; b < this.puffs.length; b++) {
          if (a === b) continue;
          const q = this.puffs[b],
            dx = q.x - p.x,
            dy = q.y - p.y,
            dz = q.z - p.z,
            t = dx * L.x + dy * L.y + dz * L.z;
          if (t <= 0) continue;
          const R = q.s * 0.7,
            m = R * R - (dx * dx + dy * dy + dz * dz - t * t);
          if (m > 0) depth += Math.sqrt(m) * Math.min(1, t / (q.s * 0.5));
        }
        p.l = Math.exp(-depth / 620);
      }
    }
    this.shade(base);
    const g = new InstancedBufferGeometry(),
      m = Math.max(1, this.puffs.length);
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new InstancedBufferAttribute(new Float32Array(m * 4), 4);
    this.c = new InstancedBufferAttribute(new Float32Array(m * 4), 4);
    this.a.setUsage(DynamicDrawUsage);
    this.c.setUsage(DynamicDrawUsage);
    g.setAttribute('iP', this.a);
    g.setAttribute('iR', this.c);
    g.instanceCount = this.puffs.length;
    this.order = this.puffs.map((_, i) => ({ i, d: 0, x: 0, z: 0 }));
    this.mesh = new Mesh(
      g,
      new ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: { ...atmo, tP: { value: puffTexture() } },
        vertexShader: /* glsl */ `attribute vec4 iP; attribute vec4 iR; varying vec2 vU, vQ, vC; varying vec3 vP, vR, vUp, vF; varying vec2 vB;
        void main() { vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float c = cos(iR.x), s = sin(iR.x); vC = vec2(c, s); vU = vec2(mod(iR.w, 2.0), floor(iR.w * 0.5)) + 0.5; vQ = position.xy;
          vP = iP.xyz + (r * position.x + u * position.y * 0.82) * iP.w; vR = r; vUp = u; vF = normalize(cameraPosition - iP.xyz); vB = iR.yz; vP.y = max(vP.y, iP.y - iP.w * 0.42);
          gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
        fragmentShader: /* glsl */ `uniform sampler2D tP; varying vec2 vU, vQ, vC; varying vec3 vP, vR, vUp, vF; varying vec2 vB; ${ATMO_GLSL}
        void main() {
          vec2 q = mat2(vC.x, vC.y, -vC.y, vC.x) * vQ; if (max(abs(q.x), abs(q.y)) > 0.99) discard; // girado, o canto cairia no tufo vizinho
          vec4 t = texture2D(tP, (vU + q * 0.492) * 0.5); if (t.a < 0.012) discard;
          float dist = distance(cameraPosition, vP); vec3 V = (cameraPosition - vP) / dist;
          // normal do tufo (girada de volta) somada à da nuvem inteira: cada bolha tem lado claro e lado escuro
          vec2 n = t.rg * 2.0 - 1.0; n = vec2(n.x * vC.x + n.y * vC.y, -n.x * vC.y + n.y * vC.x) * 0.8 + vQ * 0.5;
          vec3 N = normalize(vR * n.x + vUp * n.y + vF * 0.75 + vec3(0.0, (vB.x - 0.4) * 0.7, 0.0));
          float w = clamp(dot(N, uSunDir) * 0.62 + 0.38, 0.0, 1.0), thin = 1.0 - t.b * t.a;
          float back = pow(max(dot(-V, uSunDir), 0.0), 8.0) * thin * thin * 2.2; // borda prateada contra o sol
          float sun = vB.y * (0.1 + 0.46 * w * w) + 0.06 * (1.0 - vB.y) * vB.x + 0.35 * back * (0.4 + 0.6 * vB.y);
          vec3 c = uSunCol * sun + uAmbient * mix(0.34, 0.74, clamp(vB.x * 0.7 + N.y * 0.3, 0.0, 1.0));
          float a = t.a * smoothstep(60.0, 420.0, dist) * (1.0 - smoothstep(17000.0, 23000.0, length(vP.xz - cameraPosition.xz)));
          gl_FragColor = vec4(aerial(c, vP, cameraPosition), a * 0.95);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
      }),
    );
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 5;
    this.group.add(this.mesh);
    this.group.visible = this.puffs.length > 0;
  }

  /** Mapa de sombra no chão: cada tufo vira um disco macio numa textura que se repete junto com o campo. */
  private shade(base: number) {
    const n = 512,
      h = new Float32Array(n * n),
      d = new Uint8Array(n * n),
      k = n / SPAN;
    for (const p of this.puffs) {
      const u = (p.x / SPAN + 0.5) * n,
        v = (p.z / SPAN + 0.5) * n,
        r = Math.max(1, p.s * 0.85 * k),
        R = Math.ceil(r);
      for (let j = -R; j <= R; j++)
        for (let i = -R; i <= R; i++) {
          const q = 1 - (i * i + j * j) / (r * r);
          if (q > 0) h[((((Math.round(v) + j) % n) + n) % n) * n + ((((Math.round(u) + i) % n) + n) % n)] += q * p.s * k * 0.55;
        }
    }
    for (let i = 0; i < d.length; i++) d[i] = 255 * (1 - Math.exp(-h[i]));
    const t = new DataTexture(d, n, n, RedFormat);
    t.wrapS = t.wrapT = RepeatWrapping;
    t.magFilter = LinearFilter;
    t.minFilter = LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    atmo.uShade.value.dispose();
    atmo.uShade.value = t;
    atmo.uShadeK.value.set(SPAN, base + 120, this.puffs.length ? 0.82 * Math.min(1, atmo.uSunDir.value.y / 0.25) : 0, 0);
  }

  update(cam: Camera, dt: number) {
    if (!this.puffs.length) return;
    this.v.setFromMatrixPosition(cam.matrixWorld);
    this.timer -= dt;
    if (this.v.distanceTo(this.last) < 120 && this.timer > 0) return;
    this.timer = 1.5;
    this.last.copy(this.v);
    const { x, y, z } = this.v,
      wrap = (p: number, c: number) => p + Math.round((c - p) / SPAN) * SPAN;
    for (const o of this.order) {
      const p = this.puffs[o.i];
      o.x = wrap(p.x, x);
      o.z = wrap(p.z, z);
      o.d = (o.x - x) ** 2 + (p.y - y) ** 2 + (o.z - z) ** 2;
    }
    this.order.sort((p, q) => q.d - p.d);
    this.order.forEach((o, k) => {
      const p = this.puffs[o.i];
      this.a.setXYZW(k, o.x, p.y, o.z, p.s);
      this.c.setXYZW(k, p.r, p.b, p.l, p.k);
    });
    this.a.needsUpdate = this.c.needsUpdate = true;
  }
  /** densidade local 0..1, para "entrar" na nuvem */
  inside(p: Vector3): number {
    let d = 0;
    for (const o of this.order) {
      const q = this.puffs[o.i],
        r = Math.hypot(o.x - p.x, (q.y - p.y) * 1.3, o.z - p.z);
      if (r < q.s * 0.75) d += 1 - r / (q.s * 0.75);
    }
    return Math.min(1, d);
  }
  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.uniforms.tP.value.dispose();
    this.mesh.material.dispose();
  }
}
