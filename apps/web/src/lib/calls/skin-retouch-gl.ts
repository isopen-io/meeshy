import type { SkinRetouchPort, SpriteSurface, SurfacePort } from './face-effects-draw';
import { packedEllipses, SKIN_RETOUCH_FRAGMENT } from './skin-retouch';

/**
 * **LA RETOUCHE DU GPU** (#9212) — Teint naturel et Peau lissée en UNE passe
 * WebGL2 limitée à la zone du visage. La basse fréquence et la passe fine sont
 * des réductions de la zone (lissées par le filtre du canevas là où il existe),
 * relues en bilinéaire par le shader ; le masque de peau est calculé pixel par
 * pixel (`SKIN_RETOUCH_FRAGMENT`). Sans WebGL2, ou à un shader refusé, elle ne
 * dessine rien et le dit : le lissage retombe sur le flou dans l'ovale.
 */

const VERTEX = `#version 300 es
in vec2 a_position;
void main() { gl_Position = vec4(a_position, 0.0, 1.0); }`;

const STEP = 32;
const LOW_SCALE = 4;
const FINE_SCALE = 2;

/** Les surfaces de travail montent par paliers de 32 px : un visage qui bouge d'un pixel ne réalloue rien. */
export const retouchSurfaceSize = (pixels: number): number => Math.max(STEP, Math.ceil(pixels / STEP) * STEP);

export type WebglPort = () => WebGL2RenderingContext | null;

export type SkinRetouchOptions = { readonly surface: SurfacePort; readonly webgl: WebglPort };

type Uniform = (name: string) => WebGLUniformLocation | null;

type Gpu = { readonly gl: WebGL2RenderingContext; readonly uniform: Uniform; readonly textures: readonly [WebGLTexture, WebGLTexture, WebGLTexture] };

function compile(gl: WebGL2RenderingContext, kind: number, source: string): WebGLShader {
  const shader = gl.createShader(kind);
  if (shader === null) throw new Error('skin-retouch: shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) !== true) throw new Error(`skin-retouch: ${gl.getShaderInfoLog(shader) ?? 'compile'}`);
  return shader;
}

function texture(gl: WebGL2RenderingContext): WebGLTexture {
  const made = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, made);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return made;
}

function prepare(gl: WebGL2RenderingContext): Gpu {
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, SKIN_RETOUCH_FRAGMENT));
  gl.bindAttribLocation(program, 0, 'a_position');
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) throw new Error(`skin-retouch: ${gl.getProgramInfoLog(program) ?? 'link'}`);
  gl.useProgram(program);
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const locations = new Map<string, WebGLUniformLocation | null>();
  const uniform: Uniform = (name) => {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name) ?? null;
  };
  const textures = [texture(gl), texture(gl), texture(gl)] as const;
  ['u_original', 'u_low', 'u_fine'].forEach((name, unit) => gl.uniform1i(uniform(name), unit));
  return { gl, uniform, textures };
}

type Pass = { readonly key: string; readonly scale: number; readonly filter: string };

type Drawn = { readonly work: SpriteSurface; readonly uv: readonly [number, number] };

type Surfaces = Map<string, { readonly width: number; readonly height: number; readonly surface: SpriteSurface }>;

export function createSkinRetouch(options: SkinRetouchOptions): SkinRetouchPort {
  const state: { gpu: Gpu | null | undefined } = { gpu: undefined };
  const surfaces: Surfaces = new Map();

  const gpu = (): Gpu | null => {
    if (state.gpu !== undefined) return state.gpu;
    const gl = options.webgl();
    try {
      state.gpu = gl === null ? null : prepare(gl);
    } catch {
      state.gpu = null;
    }
    return state.gpu;
  };

  const surfaceFor = (key: string, width: number, height: number): SpriteSurface | null => {
    const w = retouchSurfaceSize(width);
    const h = retouchSurfaceSize(height);
    const kept = surfaces.get(key);
    if (kept !== undefined && kept.width >= w && kept.height >= h) return kept.surface;
    const made = options.surface(Math.max(w, kept?.width ?? 0), Math.max(h, kept?.height ?? 0));
    if (made === null) return null;
    surfaces.set(key, { width: Math.max(w, kept?.width ?? 0), height: Math.max(h, kept?.height ?? 0), surface: made });
    return made;
  };

  return ({ target, geometry, region, plan }) => {
    const ready = gpu();
    if (ready === null || ready.gl.isContextLost()) return false;
    const { gl, uniform, textures } = ready;
    const draw = ({ key, scale, filter }: Pass): Drawn | null => {
      const width = Math.max(1, Math.ceil(region.width / scale));
      const height = Math.max(1, Math.ceil(region.height / scale));
      const work = surfaceFor(key, width, height);
      const size = surfaces.get(key);
      if (work === null || size === undefined) return null;
      work.context.clearRect(0, 0, size.width, size.height);
      work.context.filter = filter;
      work.context.drawImage(target.source, region.x, region.y, region.width, region.height, 0, 0, width, height);
      work.context.filter = 'none';
      return { work, uv: [1 / scale / size.width, 1 / scale / size.height] };
    };
    const original = draw({ key: 'original', scale: 1, filter: 'none' });
    const low = draw({ key: 'low', scale: LOW_SCALE, filter: 'blur(1px)' });
    const fine = plan.usesFinePass ? draw({ key: 'fine', scale: FINE_SCALE, filter: 'none' }) : original;
    if (original === null || low === null || fine === null) return false;
    const canvas = gl.canvas as unknown as { width: number; height: number };
    if (canvas.width !== region.width || canvas.height !== region.height) Object.assign(canvas, { width: region.width, height: region.height });
    gl.viewport(0, 0, region.width, region.height);
    [original, low, fine].forEach((pass, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, textures[unit] ?? null);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, pass.work.canvas as TexImageSource);
    });
    gl.uniform2f(uniform('u_size'), region.width, region.height);
    gl.uniform2f(uniform('u_origUv'), original.uv[0], original.uv[1]);
    gl.uniform2f(uniform('u_lowUv'), low.uv[0], low.uv[1]);
    gl.uniform2f(uniform('u_fineUv'), fine.uv[0], fine.uv[1]);
    gl.uniform4fv(uniform('u_ellipses'), packedEllipses(geometry, { x: region.x, y: region.y }));
    gl.uniform2f(uniform('u_rot'), geometry.rotation.cos, geometry.rotation.sin);
    gl.uniform4f(uniform('u_strength'), plan.tone, plan.smoothing, plan.texture, plan.underEye);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    target.context.drawImage(gl.canvas as CanvasImageSource, 0, 0, region.width, region.height, region.x, region.y, region.width, region.height);
    return true;
  };
}

/** Le contexte WebGL2 du navigateur (worker compris), ou `null`. */
export function browserWebgl(): WebglPort {
  return () => {
    if (typeof OffscreenCanvas === 'undefined') return null;
    return new OffscreenCanvas(1, 1).getContext('webgl2', { alpha: false, antialias: false, depth: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
  };
}
