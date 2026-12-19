import type { FaceEffect } from './video-effects';

/**
 * **TEINT NATUREL ET PEAU LISSÉE** (#9212) — miroir web des deux traitements du
 * visage d'iOS (`CallSkinRetouch.swift` + `Shaders/CallSkinRetouch.metal`,
 * #9196) et d'Android (`CallSkinRetouch.kt`), en pixels y vers le BAS :
 *
 * - **Teint naturel**, imperceptible : chrominance tirée vers sa moyenne
 *   LOCALE, micro-ombres comblées, reflets gras atténués, relevé de luminance
 *   plafonné à +4 %. Illuminer n'est pas éclaircir : la teinte moyenne ne
 *   bouge pas.
 * - **Peau lissée** : séparation de fréquences — la basse fréquence remplace la
 *   luminance, la texture fine (pores, grain) est réinjectée à 35 %.
 *
 * Le masque de peau n'est pas une image : la géométrie du visage (ellipses
 * inclinées selon la ligne des yeux ; yeux, sourcils, bouche exclus)
 * multipliée par une vraisemblance de peau en YCbCr, stable d'une carnation à
 * l'autre. Le noyau de référence (`retouchPixels`) et la passe du GPU
 * (`SKIN_RETOUCH_FRAGMENT`, `skin-retouch-gl.ts`) portent la MÊME loi.
 */

export const TEXTURE_KEPT = 0.35;
export const UNDER_EYE_SHARE = 0.6;
/** Le curseur de Peau lissée par défaut (iOS `skinSmoothingIntensity`). */
export const SKIN_SMOOTHING_DEFAULT = 0.4;
/** La peau lissée du Bébé, au moins (#19779). */
export const BABY_SMOOTHING = 0.4;

export type SkinRetouchPlan = {
  readonly tone: number;
  readonly smoothing: number;
  readonly texture: number;
  readonly underEye: number;
  readonly usesFinePass: boolean;
};

export type SkinRetouchPlanInput = {
  readonly effect: FaceEffect;
  readonly intensity: number;
  readonly naturalComplexion: boolean;
  readonly smoothingDegraded: boolean;
  readonly exhausted: boolean;
  readonly balanced: boolean;
  readonly constrained: boolean;
};

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high);

const smoothingOf = ({ effect, intensity, smoothingDegraded, exhausted }: SkinRetouchPlanInput): number => {
  if (smoothingDegraded || exhausted) return 0;
  if (effect === 'smoothing') return clamp(intensity, 0, 1);
  if (effect === 'baby') return clamp(intensity, BABY_SMOOTHING, 1);
  return 0;
};

/** Ce que l'image courante reçoit ; `null` : rien à faire, ou un effet stylisé remplace la retouche. */
export function skinRetouchPlan(input: SkinRetouchPlanInput): SkinRetouchPlan | null {
  if (input.effect !== 'none' && input.effect !== 'smoothing' && input.effect !== 'baby') return null;
  const tone = input.naturalComplexion && !input.constrained && !input.exhausted ? 1 : 0;
  const smoothing = smoothingOf(input);
  if (tone <= 0 && smoothing <= 0) return null;
  const degraded = !input.balanced || input.smoothingDegraded || input.constrained;
  return { tone, smoothing, texture: TEXTURE_KEPT, underEye: smoothing * UNDER_EYE_SHARE, usesFinePass: !degraded };
}

type Point = { readonly x: number; readonly y: number };
type Box = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type SkinEllipse = { readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number };

export type SkinLandmarks = { readonly bounds: Box; readonly leftEye?: Point; readonly rightEye?: Point; readonly mouth?: Point };

export type SkinMaskGeometry = {
  readonly face: SkinEllipse;
  readonly leftEye: SkinEllipse;
  readonly rightEye: SkinEllipse;
  readonly leftBrow: SkinEllipse;
  readonly rightBrow: SkinEllipse;
  readonly mouth: SkinEllipse;
  readonly leftUnderEye: SkinEllipse;
  readonly rightUnderEye: SkinEllipse;
  /** (cos, sin) de l'inclinaison de la ligne des yeux. */
  readonly rotation: { readonly cos: number; readonly sin: number };
  readonly isSkin: (point: Point) => boolean;
  /** La zone rendue, en pixels entiers : l'ellipse du visage quelle que soit son inclinaison, bornée à l'image. */
  readonly region: (width: number, height: number) => Box;
};

export const MAX_TILT = Math.PI / 4;
const EYE_LINE = 0.38;

type Rotation = SkinMaskGeometry['rotation'];

const ellipseDistance = (x: number, y: number, e: SkinEllipse, { cos, sin }: Rotation): number => {
  const dx = x - e.cx;
  const dy = y - e.cy;
  const lx = (dx * cos + dy * sin) / Math.max(e.rx, 1);
  const ly = (-dx * sin + dy * cos) / Math.max(e.ry, 1);
  return Math.hypot(lx, ly);
};

export function skinMaskGeometry(landmarks: SkinLandmarks): SkinMaskGeometry {
  const box = landmarks.bounds;
  const w = box.width;
  const h = box.height;
  const midX = box.x + w / 2;
  const estimatedY = box.y + h * EYE_LINE;
  const [first, second] = [landmarks.leftEye ?? { x: midX - w * 0.2, y: estimatedY }, landmarks.rightEye ?? { x: midX + w * 0.2, y: estimatedY }].sort((a, b) => a.x - b.x) as [Point, Point];
  const tilt = clamp(Math.atan2(second.y - first.y, second.x - first.x), -MAX_TILT, MAX_TILT);
  const rotation = { cos: Math.cos(tilt), sin: Math.sin(tilt) };
  const up = { x: rotation.sin, y: -rotation.cos };
  const shifted = (point: Point, by: number): Point => ({ x: point.x + up.x * by, y: point.y + up.y * by });
  const ellipse = (center: Point, rx: number, ry: number): SkinEllipse => ({ cx: center.x, cy: center.y, rx, ry });
  const eyeMid = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  const face = ellipse(shifted({ x: midX, y: box.y + h / 2 }, h * 0.08), w * 0.52, h * 0.62);
  const leftEye = ellipse(first, w * 0.13, h * 0.075);
  const rightEye = ellipse(second, w * 0.13, h * 0.075);
  const leftBrow = ellipse(shifted(first, h * 0.11), w * 0.15, h * 0.045);
  const rightBrow = ellipse(shifted(second, h * 0.11), w * 0.15, h * 0.045);
  const mouth = ellipse(landmarks.mouth ?? shifted(eyeMid, -h * 0.4), w * 0.21, h * 0.1);
  const excluded = [leftEye, rightEye, leftBrow, rightBrow, mouth];
  return {
    face,
    leftEye,
    rightEye,
    leftBrow,
    rightBrow,
    mouth,
    leftUnderEye: ellipse(shifted(first, -h * 0.11), w * 0.12, h * 0.05),
    rightUnderEye: ellipse(shifted(second, -h * 0.11), w * 0.12, h * 0.05),
    rotation,
    isSkin: ({ x, y }) => ellipseDistance(x, y, face, rotation) <= 1 && excluded.every((e) => ellipseDistance(x, y, e, rotation) > 1),
    region: (width, height) => {
      const reach = Math.max(face.rx, face.ry) * 1.02;
      const x0 = clamp(Math.floor(face.cx - reach), 0, width);
      const y0 = clamp(Math.floor(face.cy - reach), 0, height);
      const x1 = clamp(Math.ceil(face.cx + reach), 0, width);
      const y1 = clamp(Math.ceil(face.cy + reach), 0, height);
      return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    },
  };
}

/** Les ellipses dans l'ordre où la passe du GPU les lit (`u_ellipses[8]`), puis la rotation. */
export const packedEllipses = (g: SkinMaskGeometry, origin: Point): Float32Array =>
  Float32Array.from([g.face, g.leftEye, g.rightEye, g.leftBrow, g.rightBrow, g.mouth, g.leftUnderEye, g.rightUnderEye].flatMap((e) => [e.cx - origin.x, e.cy - origin.y, e.rx, e.ry]));

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

type Ycc = readonly [number, number, number];

const toYcc = (r: number, g: number, b: number): Ycc => {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  return [y, (b - y) * 0.564, (r - y) * 0.713];
};

const skinLikelihood = ([y, cb, cr]: Ycc): number => (1 - smoothstep(0.7, 1.15, Math.hypot((cb + 0.085) / 0.115, (cr - 0.095) / 0.095))) * smoothstep(0.035, 0.11, y);

export type RetouchInput = {
  readonly original: Uint8ClampedArray;
  readonly lowPass: Uint8ClampedArray;
  readonly finePass: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
};

const read = (pixels: Uint8ClampedArray, at: number): Ycc => toYcc((pixels[at] ?? 0) / 255, (pixels[at + 1] ?? 0) / 255, (pixels[at + 2] ?? 0) / 255);

/** Le pixel retouché, ou `null` s'il n'est pas de la peau (il reste l'original). */
function retouchedAt(x: number, y: number, o: Ycc, l: Ycc, f: Ycc, g: SkinMaskGeometry, plan: SkinRetouchPlan): readonly [number, number, number] | null {
  const outside = (e: SkinEllipse): number => smoothstep(0.85, 1.25, ellipseDistance(x, y, e, g.rotation));
  const geometry = (1 - smoothstep(0.78, 1, ellipseDistance(x, y, g.face, g.rotation))) * outside(g.leftEye) * outside(g.rightEye) * outside(g.leftBrow) * outside(g.rightBrow) * outside(g.mouth);
  if (geometry <= 0) return null;
  const skin = Math.min(skinLikelihood(l), skinLikelihood(o));
  const mask = geometry * skin;
  if (mask <= 0) return null;
  const tone = plan.tone * mask;
  const smoothing = plan.smoothing * mask;
  const lift = Math.min(0.022 * (1 - o[0]) + 0.35 * Math.max(l[0] - o[0], 0), 0.04);
  const shine = smoothstep(0.8, 0.97, o[0]) * 0.35 * Math.max(o[0] - l[0], 0);
  const toned = o[0] + tone * (lift - shine);
  const mixed = (a: number, b: number, t: number): number => a + (b - a) * t;
  const cb = mixed(mixed(o[1], l[1], 0.45 * tone), l[1], 0.55 * smoothing);
  const cr = mixed(mixed(o[2], l[2], 0.45 * tone), l[2], 0.55 * smoothing);
  const textured = l[0] + (o[0] - f[0]) * plan.texture + (toned - o[0]);
  const luma = mixed(toned, textured, smoothing);
  const under = Math.min(1, 1 - smoothstep(0.6, 1, ellipseDistance(x, y, g.leftUnderEye, g.rotation)) + (1 - smoothstep(0.6, 1, ellipseDistance(x, y, g.rightUnderEye, g.rotation))));
  const lit = luma + plan.underEye * under * skin * 0.035 * (1 - luma);
  return [lit + 1.403 * cr, lit - 0.344 * cb - 0.714 * cr, lit + 1.773 * cb];
}

/** Le noyau de référence : la même loi que la passe du GPU, sur des tampons RGBA de même taille. Rend un NOUVEAU tampon. */
export function retouchPixels(input: RetouchInput, geometry: SkinMaskGeometry, plan: SkinRetouchPlan): Uint8ClampedArray {
  const output = Uint8ClampedArray.from(input.original);
  Array.from({ length: input.width * input.height }, (_, index) => index).forEach((index) => {
    const at = index * 4;
    const rgb = retouchedAt((index % input.width) + 0.5, Math.floor(index / input.width) + 0.5, read(input.original, at), read(input.lowPass, at), read(input.finePass, at), geometry, plan);
    if (rgb !== null) output.set(rgb.map((channel) => Math.round(clamp(channel, 0, 1) * 255)), at);
  });
  return output;
}

/** Un flou gaussien séparable de référence (bords répétés), pour fabriquer la basse fréquence et la passe fine hors GPU. */
export function gaussianBlurPixels(pixels: Uint8ClampedArray, width: number, height: number, sigma: number): Uint8ClampedArray {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const raw = Array.from({ length: radius * 2 + 1 }, (_, i) => Math.exp(-((i - radius) ** 2) / (2 * sigma * sigma)));
  const total = raw.reduce((sum, weight) => sum + weight, 0);
  const weights = raw.map((weight) => weight / total);
  const pass = (source: Float32Array, horizontal: boolean): Float32Array =>
    Float32Array.from({ length: source.length }, (_, at) => {
      const channel = at % 4;
      const index = (at - channel) / 4;
      const x = index % width;
      const y = Math.floor(index / width);
      return weights.reduce((sum, weight, i) => {
        const sx = horizontal ? clamp(x + i - radius, 0, width - 1) : x;
        const sy = horizontal ? y : clamp(y + i - radius, 0, height - 1);
        return sum + (source[(sy * width + sx) * 4 + channel] ?? 0) * weight;
      }, 0);
    });
  return Uint8ClampedArray.from(pass(pass(Float32Array.from(pixels), true), false), Math.round);
}

/**
 * La passe du GPU (WebGL2), port de `meeshySkinRetouch` (Metal) : une passe
 * sur la zone du visage, le masque calculé pixel par pixel. `u_ellipses` :
 * visage, yeux G/D, sourcils G/D, bouche, cernes G/D, en pixels de la zone ;
 * `u_*Uv` passent d'un pixel de la zone à la coordonnée de sa texture (la
 * basse fréquence est réduite, les surfaces arrondies à leur palier).
 */
export const SKIN_RETOUCH_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_original;
uniform sampler2D u_low;
uniform sampler2D u_fine;
uniform vec2 u_size;
uniform vec2 u_origUv;
uniform vec2 u_fineUv;
uniform vec2 u_lowUv;
uniform vec4 u_ellipses[8];
uniform vec2 u_rot;
uniform vec4 u_strength;
out vec4 o_color;
vec3 toYcc(vec3 c) { float y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(y, (c.b - y) * 0.564, (c.r - y) * 0.713); }
vec3 toRgb(vec3 v) { return vec3(v.x + 1.403 * v.z, v.x - 0.344 * v.y - 0.714 * v.z, v.x + 1.773 * v.y); }
float ellipse(vec2 p, vec4 e) { vec2 d = p - e.xy; vec2 local = vec2(d.x * u_rot.x + d.y * u_rot.y, -d.x * u_rot.y + d.y * u_rot.x); return length(local / max(e.zw, vec2(1.0))); }
float skinLikelihood(vec3 ycc) { vec2 chroma = (ycc.yz - vec2(-0.085, 0.095)) / vec2(0.115, 0.095); return (1.0 - smoothstep(0.7, 1.15, length(chroma))) * smoothstep(0.035, 0.11, ycc.x); }
float outside(vec2 p, vec4 e) { return smoothstep(0.85, 1.25, ellipse(p, e)); }
void main() {
  vec2 p = vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y);
  vec4 original = texture(u_original, p * u_origUv);
  float geometry = 1.0 - smoothstep(0.78, 1.0, ellipse(p, u_ellipses[0]));
  geometry *= outside(p, u_ellipses[1]) * outside(p, u_ellipses[2]) * outside(p, u_ellipses[3]) * outside(p, u_ellipses[4]) * outside(p, u_ellipses[5]);
  vec3 o = toYcc(original.rgb);
  vec3 l = toYcc(texture(u_low, p * u_lowUv).rgb);
  vec3 f = toYcc(texture(u_fine, p * u_fineUv).rgb);
  float skin = min(skinLikelihood(l), skinLikelihood(o));
  float mask = geometry * skin;
  if (mask <= 0.0) { o_color = original; return; }
  float tone = u_strength.x * mask;
  float smoothing = u_strength.y * mask;
  vec3 r = o;
  r.yz = mix(o.yz, l.yz, 0.45 * tone);
  float lift = min(0.022 * (1.0 - o.x) + 0.35 * max(l.x - o.x, 0.0), 0.04);
  float shine = smoothstep(0.80, 0.97, o.x) * 0.35 * max(o.x - l.x, 0.0);
  r.x = o.x + tone * (lift - shine);
  float textured = l.x + (o.x - f.x) * u_strength.z + (r.x - o.x);
  r.x = mix(r.x, textured, smoothing);
  r.yz = mix(r.yz, l.yz, 0.55 * smoothing);
  float under = min(1.0, (1.0 - smoothstep(0.6, 1.0, ellipse(p, u_ellipses[6]))) + (1.0 - smoothstep(0.6, 1.0, ellipse(p, u_ellipses[7]))));
  r.x += u_strength.w * under * skin * 0.035 * (1.0 - r.x);
  o_color = vec4(clamp(toRgb(r), 0.0, 1.0), original.a);
}`;
