import { Color, DataTexture, type Texture, Vector3, Vector4, type Material, type IUniform } from 'three';

// Céu e perspectiva aérea compartilham a mesma função: o horizonte do terreno dissolve no céu sem emenda.
export type TimeId = 'manha' | 'dia' | 'tarde' | 'noite';
interface Preset {
  name: string;
  el: number;
  az: number;
  sun: number[];
  zenith: number[];
  horizon: number[];
  horizonSun: number[];
  glow: number[];
  ambient: number[];
  haze: number;
  exposure: number;
  /** luzes acesas, 0 a 1 */ night: number;
}
export const TIMES: Record<TimeId, Preset> = {
  manha: {
    name: 'Manhã',
    el: 24,
    az: 75,
    sun: [3.3, 2.75, 2.1],
    zenith: [0.1, 0.25, 0.62],
    horizon: [0.62, 0.76, 0.92],
    horizonSun: [1.0, 0.9, 0.74],
    glow: [1.0, 0.78, 0.5],
    ambient: [0.5, 0.58, 0.7],
    haze: 1.5,
    exposure: 0.92,
    night: 0,
  },
  dia: {
    name: 'Meio-dia',
    el: 58,
    az: 35,
    sun: [3.7, 3.5, 3.15],
    zenith: [0.075, 0.22, 0.62],
    horizon: [0.6, 0.78, 0.98],
    horizonSun: [0.76, 0.87, 1.0],
    glow: [0.7, 0.66, 0.55],
    ambient: [0.5, 0.6, 0.75],
    haze: 1,
    exposure: 0.86,
    night: 0,
  },
  tarde: {
    name: 'Pôr do sol',
    el: 5.5,
    az: 278,
    sun: [3.9, 1.95, 0.85],
    zenith: [0.08, 0.15, 0.34],
    horizon: [0.52, 0.44, 0.44],
    horizonSun: [1.35, 0.68, 0.28],
    glow: [1.7, 0.72, 0.22],
    ambient: [0.4, 0.38, 0.44],
    haze: 1.9,
    exposure: 1.0,
    night: 0.2,
  },
  // lua cheia: o "sol" daqui em diante é ela
  noite: {
    name: 'Noite',
    el: 38,
    az: 60,
    sun: [0.115, 0.14, 0.19],
    zenith: [0.0035, 0.0065, 0.016],
    horizon: [0.014, 0.02, 0.034],
    horizonSun: [0.02, 0.026, 0.04],
    glow: [0.02, 0.025, 0.035],
    ambient: [0.02, 0.026, 0.042],
    haze: 1.1,
    exposure: 1.5,
    night: 1,
  },
};

export const atmo = {
  uSunDir: { value: new Vector3(0, 1, 0) },
  uSunCol: { value: new Color() },
  uZenith: { value: new Color() },
  uHorizon: { value: new Color() },
  uHorizonSun: { value: new Color() },
  uGlow: { value: new Color() },
  uAmbient: { value: new Color() },
  uHaze: { value: 1 },
  uTime: { value: 0 },
  uNight: { value: 0 },
  /** pixels reais por pixel de tela, para o tamanho dos pontos de luz */ uPx: { value: 1 },
  /** sombra das nuvens: textura ladrilhada, lado do ladrilho (m), altura da base e força */
  uShade: { value: new DataTexture(new Uint8Array(4), 1, 1) as Texture },
  uShadeK: { value: new Vector4(1, 0, 0, 0) },
  /** farol de pouso: posição, direção e alcance (0 = apagado) */
  uLampP: { value: new Vector3() },
  uLampD: { value: new Vector3(0, 0, -1) },
  uLampR: { value: 0 },
} satisfies Record<string, IUniform>;

export function setTime(id: TimeId, latitude: number): Preset {
  const t = TIMES[id],
    el = (t.el * Math.PI) / 180;
  // no hemisfério norte o sol culmina ao sul
  const azd = latitude > 10 && id === 'dia' ? 180 - t.az : t.az,
    az = (azd * Math.PI) / 180;
  atmo.uSunDir.value.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  atmo.uSunCol.value.fromArray(t.sun);
  atmo.uZenith.value.fromArray(t.zenith);
  atmo.uHorizon.value.fromArray(t.horizon);
  atmo.uHorizonSun.value.fromArray(t.horizonSun);
  atmo.uGlow.value.fromArray(t.glow);
  atmo.uAmbient.value.fromArray(t.ambient);
  atmo.uHaze.value = t.haze;
  atmo.uNight.value = t.night;
  return t;
}

export const ATMO_GLSL = /* glsl */ `
uniform vec3 uSunDir, uSunCol, uZenith, uHorizon, uHorizonSun, uGlow, uAmbient;
uniform float uHaze, uTime, uNight, uLampR; uniform vec3 uLampP, uLampD; uniform vec4 uShadeK; uniform sampler2D uShade;
vec3 skyColor(vec3 d, float camY) {
  float h = max(d.y, 0.0), mu = dot(d, uSunDir);
  vec3 hor = mix(uHorizon, uHorizonSun, pow(mu * 0.5 + 0.5, 4.0));
  float thin = exp(-max(camY, 0.0) / 14000.0);
  vec3 zen = uZenith * mix(0.35, 1.0, thin);
  vec3 c = mix(hor, zen, 1.0 - exp(-h * mix(9.0, 4.2, thin)));
  float m = max(mu, 0.0);
  c += uGlow * (0.16 * pow(m, 6.0) * exp(-h * 2.0) + 0.28 * pow(m, 48.0) + 0.5 * pow(m, 600.0));
  return c;
}
/** 1 = sol direto, 0 = sombra de nuvem */
float cloudLight(vec3 p) {
  if (uShadeK.z <= 0.0 || p.y > uShadeK.y) return 1.0;
  return 1.0 - uShadeK.z * texture2D(uShade, (p.xz + uSunDir.xz * (uShadeK.y - p.y) / max(uSunDir.y, 0.18)) / uShadeK.x + 0.5).r;
}
vec3 landingLight(vec3 p) {
  if (uLampR <= 0.0) return vec3(0.0);
  vec3 v = p - uLampP; float d = length(v), a = dot(v / max(d, 0.01), uLampD);
  return vec3(1.0, 0.95, 0.85) * pow(smoothstep(0.93, 1.0, a), 2.2) * 1.5 * pow(smoothstep(uLampR, 0.0, d), 1.5) * smoothstep(1.0, 12.0, d);
}
float atmoDepth(float y0, float y1, float dist, float H) {
  float a = exp(-max(y0, 0.0) / H), dy = y1 - y0;
  if (abs(dy) < 1.0) return dist * a;
  return dist * H * (a - exp(-max(y1, -200.0) / H)) / dy;
}
vec3 aerial(vec3 col, vec3 p, vec3 cam) {
  vec3 v = p - cam; float d = length(v); vec3 dir = v / max(d, 0.001);
  float r = atmoDepth(cam.y, p.y, d, 8000.0) * 1.05e-5;
  float m = atmoDepth(cam.y, p.y, d, 1500.0) * 1.9e-5 * uHaze;
  vec3 T = exp(-(r * vec3(0.55, 1.1, 2.3) + m));
  vec3 L = skyColor(normalize(vec3(dir.x, max(dir.y, 0.0), dir.z)), cam.y);
  return col * T + L * (1.0 - T);
}
`;

/** Aplica a perspectiva aérea a um material padrão do three. */
export function withAtmosphere<T extends Material>(m: T): T {
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, atmo);
    sh.vertexShader =
      'varying vec3 vAtmoPos;\n' +
      sh.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
      vec4 atmoP = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        atmoP = instanceMatrix * atmoP;
      #endif
      vAtmoPos = (modelMatrix * atmoP).xyz;`,
      );
    sh.fragmentShader =
      'varying vec3 vAtmoPos;\n' +
      sh.fragmentShader.replace('#include <common>', '#include <common>\n' + ATMO_GLSL).replace(
        '#include <tonemapping_fragment>',
        `float atmoS = dot(uSunCol, vec3(0.3333)) * max(uSunDir.y, 0.1), atmoA = dot(uAmbient, vec3(0.3333));
        gl_FragColor.rgb *= (atmoA + atmoS * cloudLight(vAtmoPos)) / (atmoA + atmoS);
        gl_FragColor.rgb += diffuseColor.rgb * landingLight(vAtmoPos);
        gl_FragColor.rgb = aerial(gl_FragColor.rgb, vAtmoPos, cameraPosition);\n#include <tonemapping_fragment>`,
      );
  };
  return m;
}
