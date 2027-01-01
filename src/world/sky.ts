import { BackSide, BufferAttribute, type Camera, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, Scene, ShaderMaterial, SphereGeometry, Vector3 } from 'three';
import { ATMO_GLSL, atmo } from './atmosphere.ts';
import { puffTexture } from './noise.ts';

export function skyDome(): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide, depthWrite: false, depthTest: false, uniforms: { ...atmo },
    vertexShader: `varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: /* glsl */`varying vec3 vD; ${ATMO_GLSL}
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
      void main() {
        vec3 d = normalize(vD); vec3 c = skyColor(vec3(d.x, max(d.y, 0.0), d.z), cameraPosition.y);
        // cirros altos
        if (d.y > 0.02) { vec2 p = d.xz / (d.y + 0.12) * 2.2; p = vec2(p.x * 0.45 + p.y * 0.2, p.y * 1.5 - p.x * 0.3);
          float n = vn(p) * 0.5 + vn(p * 2.3 + 7.0) * 0.28 + vn(p * 5.1) * 0.15 + vn(p * 11.0) * 0.07;
          float a = smoothstep(0.5, 0.86, n) * smoothstep(0.02, 0.25, d.y) * 0.5; c = mix(c, (uSunCol * 0.24 + uAmbient * 0.45), a); }
        float mu = dot(d, uSunDir); c += uSunCol * (smoothstep(0.99994, 0.99997, mu) * 30.0 + 0.9 * pow(max(mu, 0.0), 3000.0)) * step(0.0, d.y);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new Mesh(new SphereGeometry(1, 48, 32), mat); m.frustumCulled = false; m.renderOrder = -10; return m;
}

/** Cena mínima só com o céu, usada para gerar o reflexo (PMREM) dos aviões. */
export function envScene(ground: [number, number, number]): Scene {
  const s = new Scene(), d = skyDome(), m = d.material as ShaderMaterial;
  m.fragmentShader = `varying vec3 vD; ${ATMO_GLSL} void main() { vec3 d = normalize(vD); vec3 c = d.y > 0.0 ? skyColor(d, 0.0) : mix(uHorizon * 0.7, vec3(${ground.map(v => v.toFixed(4)).join(',')}) * (uAmbient + uSunCol * uSunDir.y * 0.5), smoothstep(0.0, -0.25, d.y)); gl_FragColor = vec4(c, 1.0); }`;
  s.add(d); return s;
}

const SPAN = 46000;
/** Cúmulos: aglomerados de tufos iluminados como volume. O campo se repete em torno da câmera. */
export class Clouds {
  readonly group = new Group(); private readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly puffs: { x: number; y: number; z: number; s: number; r: number; b: number }[] = []; private readonly a: InstancedBufferAttribute; private readonly c: InstancedBufferAttribute;
  private last = new Vector3(1e9, 0, 0); private readonly v = new Vector3(); private readonly order: { i: number; d: number; x: number; z: number }[]; private timer = 0;

  constructor(cover: number, base: number, seed = 5) {
    let s = seed * 7919 + 1; const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    const n = Math.round(95 * cover);
    for (let i = 0; i < n; i++) {
      const cx = (rnd() - 0.5) * SPAN, cz = (rnd() - 0.5) * SPAN, w = 260 + rnd() * rnd() * 1100, k = 7 + Math.round(w / 95), y0 = base + rnd() * 160, ang = rnd() * 3, el = 0.55 + rnd() * 0.45;
      for (let j = 0; j < k; j++) {
        const t = rnd() * 6.283, r = Math.sqrt(rnd()) * w, h = (1 - r / w), px = Math.cos(t) * r, pz = Math.sin(t) * r * el, top = h * w * (0.35 + rnd() * 0.5);
        const size = w * (0.34 + 0.34 * h * (0.6 + rnd() * 0.6));
        this.puffs.push({ x: cx + px * Math.cos(ang) - pz * Math.sin(ang), z: cz + px * Math.sin(ang) + pz * Math.cos(ang), y: y0 + size * 0.5 + top * 0.55, s: size, r: rnd() * 6.283, b: Math.min(1, 0.25 + (top * 0.55 + size * 0.3) / (w * 0.62)) });
      }
    }
    const g = new InstancedBufferGeometry(), m = Math.max(1, this.puffs.length);
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new InstancedBufferAttribute(new Float32Array(m * 4), 4); this.c = new InstancedBufferAttribute(new Float32Array(m * 2), 2); this.a.setUsage(DynamicDrawUsage); this.c.setUsage(DynamicDrawUsage);
    g.setAttribute('iP', this.a); g.setAttribute('iR', this.c); g.instanceCount = this.puffs.length;
    this.order = this.puffs.map((_, i) => ({ i, d: 0, x: 0, z: 0 }));
    this.mesh = new Mesh(g, new ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { ...atmo, tP: { value: puffTexture() } },
      vertexShader: /* glsl */`attribute vec4 iP; attribute vec2 iR; varying vec2 vU; varying vec3 vP, vR, vUp, vF; varying float vB;
        void main() { vec3 r = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), u = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          float c = cos(iR.x), s = sin(iR.x); vU = mat2(c, s, -s, c) * position.xy; vP = iP.xyz + (r * position.x + u * position.y * 0.82) * iP.w;
          vR = r; vUp = u; vF = normalize(cameraPosition - iP.xyz); vB = iR.y; vU = vU * 0.5 + 0.5; vP.y = max(vP.y, iP.y - iP.w * 0.42);
          gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.0); }`,
      fragmentShader: /* glsl */`uniform sampler2D tP; varying vec2 vU; varying vec3 vP, vR, vUp, vF; varying float vB; ${ATMO_GLSL}
        void main() { vec4 t = texture2D(tP, vU); if (t.a < 0.012) discard; vec2 q = vU * 2.0 - 1.0;
          float dist = distance(cameraPosition, vP); vec3 V = (cameraPosition - vP) / dist;
          float n = (t.r - 0.5); vec3 N = normalize(vF * 0.55 + vec3(0.0, (vB - 0.45) * 1.3, 0.0) + uSunDir * n * 0.9 + (vR * q.x + vUp * q.y) * 0.0);
          float w = 0.5 + 0.5 * dot(N, uSunDir); w = w * 0.65 + 0.35 * smoothstep(0.1, 0.9, vB);
          float back = pow(max(dot(-V, uSunDir), 0.0), 6.0) * (1.0 - t.a) * 1.4;
          vec3 c = uSunCol * (0.10 + 0.34 * w * w + 0.3 * back) + uAmbient * mix(0.42, 0.72, vB) * (0.9 + 0.35 * n);
          float a = t.a * smoothstep(60.0, 420.0, dist) * (1.0 - smoothstep(17000.0, 23000.0, length(vP.xz - cameraPosition.xz)));
          gl_FragColor = vec4(aerial(c, vP, cameraPosition), a * 0.94);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.group.add(this.mesh); this.group.visible = this.puffs.length > 0;
  }

  update(cam: Camera, dt: number) {
    if (!this.puffs.length) return;
    this.v.setFromMatrixPosition(cam.matrixWorld); this.timer -= dt;
    if (this.v.distanceTo(this.last) < 120 && this.timer > 0) return;
    this.timer = 1.5; this.last.copy(this.v); const { x, y, z } = this.v, wrap = (p: number, c: number) => p + Math.round((c - p) / SPAN) * SPAN;
    for (const o of this.order) { const p = this.puffs[o.i]; o.x = wrap(p.x, x); o.z = wrap(p.z, z); o.d = (o.x - x) ** 2 + (p.y - y) ** 2 + (o.z - z) ** 2; }
    this.order.sort((p, q) => q.d - p.d);
    this.order.forEach((o, k) => { const p = this.puffs[o.i]; this.a.setXYZW(k, o.x, p.y, o.z, p.s); this.c.setXY(k, p.r, p.b); });
    this.a.needsUpdate = this.c.needsUpdate = true;
  }
  /** densidade local 0..1, para "entrar" na nuvem */
  inside(p: Vector3): number { let d = 0; for (const o of this.order) { const q = this.puffs[o.i], r = Math.hypot(o.x - p.x, (q.y - p.y) * 1.3, o.z - p.z); if (r < q.s * 0.75) d += 1 - r / (q.s * 0.75); } return Math.min(1, d); }
  dispose() { this.mesh.geometry.dispose(); this.mesh.material.uniforms.tP.value.dispose(); this.mesh.material.dispose(); }
}
