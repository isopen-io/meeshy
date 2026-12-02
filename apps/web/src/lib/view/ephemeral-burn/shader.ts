import { EPHEMERAL_BURN_IGNITION_END, EPHEMERAL_BURN_SPREAD_END } from '@meeshy/shared/utils/ephemeral-burn';

import { BURN_EDGE_NOISE, BURN_FRONT_END, BURN_FRONT_IGNITED, BURN_FRONT_START } from './law';

/**
 * LE FRAGMENT DE LA COMBUSTION (#17941) — GLSL ES 3.00, le même algorithme que
 * le shader Metal d'iOS (#17938) : UNE passe pour tout l'effet.
 *
 *   · la bulle redessinée (`u_tex`, alpha prémultiplié) est le CALQUE ENTIER :
 *     fond et lettres brûlent ensemble ; le bruit à l'échelle d'une lettre
 *     découpe le front, si bien que les lettres partent une à une et que le
 *     fond part en nappe ;
 *   · devant le front, la matière roussit ; sur le front, une lisière noire,
 *     orange puis jaune ;
 *   · au-dessus du front, des flammes montent et se couchent dans le vent
 *     (`u_drift`) ; des étincelles s'en échappent, emportées, et s'éteignent ;
 *   · derrière le front, des cendres grises dérivent et s'effacent.
 *
 * Le canvas DÉBORDE la bulle (`u_overhang`, en px CSS : gauche, haut, droite,
 * bas) pour que flammes et étincelles en sortent sans toucher la mise en page.
 * Les bornes de la courbe sont celles de `law.ts`, injectées ci-dessous.
 */

const glsl = (value: number): string => value.toFixed(3);

export const BURN_VERTEX_SOURCE = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BURN_FRAGMENT_SOURCE = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_progress;
uniform float u_front;
uniform float u_drift;
uniform float u_seed;
uniform vec2 u_size;
uniform vec4 u_overhang;
out vec4 outColor;

const float IGNITION_END = ${glsl(EPHEMERAL_BURN_IGNITION_END)};
const float SPREAD_END = ${glsl(EPHEMERAL_BURN_SPREAD_END)};
const float FRONT_START = ${glsl(BURN_FRONT_START)};
const float FRONT_IGNITED = ${glsl(BURN_FRONT_IGNITED)};
const float FRONT_END = ${glsl(BURN_FRONT_END)};
const float EDGE_NOISE = ${glsl(BURN_EDGE_NOISE)};
const float LETTER_PX = 7.0;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21) + u_seed);
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 s = f * f * (3.0 - 2.0 * f);
  float a = mix(hash(i), hash(i + vec2(1.0, 0.0)), s.x);
  float b = mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), s.x);
  return mix(a, b, s.y);
}

float frontAt(float p) {
  if (p < IGNITION_END) return mix(FRONT_START, FRONT_IGNITED, p / IGNITION_END);
  if (p < SPREAD_END) return mix(FRONT_IGNITED, FRONT_END, (p - IGNITION_END) / (SPREAD_END - IGNITION_END));
  return FRONT_END;
}

vec4 matterAt(vec2 px, float front, out float d) {
  vec2 bubble = max(u_size - vec2(u_overhang.x + u_overhang.z, u_overhang.y + u_overhang.w), vec2(1.0));
  vec2 b = (px - u_overhang.xy) / bubble;
  float along = u_front > 0.0 ? b.x : 1.0 - b.x;
  float n = noise(px / LETTER_PX) * 0.7 + noise(px / (LETTER_PX * 0.35)) * 0.3;
  d = front - (along + (n - 0.5) * EDGE_NOISE);
  return texture(u_tex, px / u_size);
}

void main() {
  vec2 uv = vec2(v_uv.x, 1.0 - v_uv.y);
  vec2 px = uv * u_size;
  float p = clamp(u_progress, 0.0, 1.0);
  float front = frontAt(p);
  float ignite = smoothstep(0.0, IGNITION_END, p);
  float alive = 1.0 - smoothstep(SPREAD_END, 1.0, p);
  float burning = ignite * (1.0 - smoothstep(0.72, 0.9, p));

  float d;
  vec4 tex = matterAt(px, front, d);
  vec3 base = tex.a > 0.0 ? tex.rgb / tex.a : vec3(0.0);

  float matter = 1.0 - smoothstep(0.0, 0.012, d);
  float heat = ignite * clamp(1.0 + d / 0.10, 0.0, 1.0) * (1.0 - step(0.0, d));
  vec3 charred = mix(base, vec3(0.16, 0.07, 0.03), heat * 0.85);
  vec3 bodyRgb = charred * tex.a * matter * alive;
  float bodyA = tex.a * matter * alive;

  float rim = exp(-pow(d / 0.018, 2.0)) * tex.a * ignite * alive;
  float rimHeat = smoothstep(-0.02, 0.02, d);
  vec3 rimColor = mix(vec3(0.05, 0.02, 0.01), mix(vec3(1.0, 0.38, 0.05), vec3(1.0, 0.86, 0.32), rimHeat), smoothstep(-0.03, 0.0, d));

  vec2 bubble = max(u_size - vec2(u_overhang.x + u_overhang.z, u_overhang.y + u_overhang.w), vec2(1.0));
  float frontX = u_overhang.x + (u_front > 0.0 ? front : 1.0 - front) * bubble.x;
  float bottom = u_overhang.y + bubble.y;
  float h = clamp((bottom - px.y) / (bubble.y + u_overhang.y), 0.0, 1.0);
  float wobble = (noise(vec2(px.y * 0.09 - p * 14.0, u_seed * 7.0)) - 0.5) * 10.0;
  float dx = px.x - frontX - u_drift * h * 22.0 - wobble;
  float width = mix(13.0, 3.0, h);
  float flicker = 0.6 + 0.4 * noise(vec2(px.x * 0.06, px.y * 0.05 + p * 24.0));
  float flame = exp(-pow(dx / width, 2.0)) * pow(1.0 - h, 1.3) * flicker * burning * 1.4;
  vec3 flameColor = mix(vec3(0.95, 0.22, 0.04), vec3(1.0, 0.82, 0.35), clamp((1.0 - h) * flame * 1.4, 0.0, 1.0));

  vec2 q = px + vec2(-u_drift * p * 70.0, p * 80.0);
  vec2 cell = floor(q / 11.0);
  float r = hash(cell);
  vec2 center = (cell + 0.5 + (vec2(hash(cell + 3.1), hash(cell + 7.7)) - 0.5) * 0.6) * 11.0;
  float spark = step(0.86, r) * smoothstep(1.8, 0.4, length(q - center));
  spark *= exp(-pow((px.x - frontX) / 46.0, 2.0)) * burning * (1.0 - h * 0.5);
  vec3 sparkColor = mix(vec3(1.0, 0.55, 0.12), vec3(1.0, 0.92, 0.6), r);

  vec2 ashPx = px - vec2(u_drift * 26.0, -10.0) * clamp(d / 0.4, 0.0, 1.0);
  float ashD;
  vec4 ashTex = matterAt(ashPx, front, ashD);
  float age = clamp(ashD / 0.35, 0.0, 1.0);
  float flake = step(0.62, noise(ashPx / 3.0)) * step(0.0, ashD);
  float ash = ashTex.a * flake * (1.0 - age) * 0.45 * ignite * (1.0 - smoothstep(0.85, 1.0, p));
  vec3 ashColor = vec3(0.42, 0.40, 0.38);

  vec3 glow = rimColor * rim * 1.3 + flameColor * flame + sparkColor * spark + ashColor * ash;
  float glowA = clamp(max(max(rim, flame), max(spark, ash)), 0.0, 1.0);
  float a = clamp(bodyA + glowA * (1.0 - bodyA), 0.0, 1.0);
  outColor = vec4(min(bodyRgb + glow, vec3(a)), a);
}
`;
