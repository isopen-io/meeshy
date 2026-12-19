import type { GlLike } from '@/lib/game/gl/engine';

import type { BurnFrame, BurnRenderer } from './runner';
import { BURN_FRAGMENT_SOURCE, BURN_VERTEX_SOURCE } from './shader';

/**
 * LE MOTEUR WEBGL2 DE LA COMBUSTION (#17941) — même forme que celui du jeu
 * (`lib/game/gl/engine.ts`, dont il étend la surface `GlLike` des quelques
 * appels de texture) : UN canvas, un triangle plein écran, UN programme.
 *
 *   · la bulle redessinée est téléversée UNE fois, en alpha prémultiplié ;
 *     chaque image ne pose ensuite que des uniformes ;
 *   · une compilation qui échoue rend `null` : l'hôte garde le repli CSS ;
 *   · `dispose()` libère texture, programme, tableau de sommets, puis PERD le
 *     contexte — le navigateur plafonne les contextes vivants, et un fil peut
 *     voir brûler plusieurs éphémères de suite.
 */

export type BurnGlLike = GlLike & {
  readonly TEXTURE_2D: number;
  readonly TEXTURE0: number;
  readonly RGBA: number;
  readonly UNSIGNED_BYTE: number;
  readonly TEXTURE_MIN_FILTER: number;
  readonly TEXTURE_MAG_FILTER: number;
  readonly TEXTURE_WRAP_S: number;
  readonly TEXTURE_WRAP_T: number;
  readonly LINEAR: number;
  readonly CLAMP_TO_EDGE: number;
  readonly UNPACK_PREMULTIPLY_ALPHA_WEBGL: number;
  uniform4f(location: object | null, x: number, y: number, z: number, w: number): void;
  uniform1i(location: object | null, value: number): void;
  createTexture(): object | null;
  bindTexture(target: number, texture: object | null): void;
  activeTexture(unit: number): void;
  texParameteri(target: number, pname: number, value: number): void;
  pixelStorei(pname: number, value: number | boolean): void;
  texImage2D(target: number, level: number, internalFormat: number, format: number, type: number, source: TexImageSource): void;
  deleteTexture(texture: object | null): void;
};

export type BurnCanvas = {
  width: number;
  height: number;
  getContext(contextId: 'webgl2', options: WebGLContextAttributes): BurnGlLike | null;
};

export type BurnOverhang = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };

/** Le canvas en px CSS (bulle + débord), le rapport de pixels, le débord et la graine du bruit. */
export type BurnGeometry = {
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
  readonly overhang: BurnOverhang;
  readonly seed: number;
};

const CONTEXT_OPTIONS: WebGLContextAttributes = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'default' };

const pixels = (value: number): number => Math.max(1, Math.round(Number.isFinite(value) ? value : 1));

function compile(gl: BurnGlLike, type: number, source: string): object | null {
  const shader = gl.createShader(type);
  if (shader === null) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS) === true) return shader;
  gl.deleteShader(shader);
  return null;
}

function link(gl: BurnGlLike): object | null {
  const vertex = compile(gl, gl.VERTEX_SHADER, BURN_VERTEX_SOURCE);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, BURN_FRAGMENT_SOURCE);
  const program = vertex !== null && fragment !== null ? gl.createProgram() : null;
  if (program !== null && vertex !== null && fragment !== null) {
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
  }
  if (vertex !== null) gl.deleteShader(vertex);
  if (fragment !== null) gl.deleteShader(fragment);
  if (program === null) return null;
  if (gl.getProgramParameter(program, gl.LINK_STATUS) === true) return program;
  gl.deleteProgram(program);
  return null;
}

function upload(gl: BurnGlLike, source: TexImageSource): object | null {
  const texture = gl.createTexture();
  if (texture === null) return null;
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  return texture;
}

export function createBurnRenderer(canvas: BurnCanvas, source: TexImageSource, geometry: BurnGeometry): BurnRenderer | null {
  const gl = canvas.getContext('webgl2', CONTEXT_OPTIONS);
  if (gl === null) return null;
  const lose = (): void => gl.getExtension('WEBGL_lose_context')?.loseContext();

  const program = link(gl);
  if (program === null) {
    lose();
    return null;
  }
  const texture = upload(gl, source);
  const vao = gl.createVertexArray();
  const location = (name: string): object | null => gl.getUniformLocation(program, name);
  const at = {
    u_tex: location('u_tex'),
    u_progress: location('u_progress'),
    u_front: location('u_front'),
    u_drift: location('u_drift'),
    u_seed: location('u_seed'),
    u_size: location('u_size'),
    u_overhang: location('u_overhang'),
  };

  canvas.width = pixels(geometry.width * geometry.ratio);
  canvas.height = pixels(geometry.height * geometry.ratio);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  gl.useProgram(program);
  gl.uniform1i(at.u_tex, 0);
  gl.uniform1f(at.u_seed, geometry.seed);
  gl.uniform2f(at.u_size, geometry.width, geometry.height);
  gl.uniform4f(at.u_overhang, geometry.overhang.left, geometry.overhang.top, geometry.overhang.right, geometry.overhang.bottom);

  let disposed = false;

  return {
    render(frame: BurnFrame) {
      if (disposed) return;
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(program);
      gl.uniform1f(at.u_progress, frame.progress);
      gl.uniform1f(at.u_front, frame.front);
      gl.uniform1f(at.u_drift, frame.drift);
      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      gl.deleteTexture(texture);
      gl.deleteProgram(program);
      if (vao !== null) gl.deleteVertexArray(vao);
      lose();
    },
  };
}
