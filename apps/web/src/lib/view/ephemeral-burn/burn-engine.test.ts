import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';

import {
  EPHEMERAL_BURN_DEFAULT_WIND,
  EPHEMERAL_BURN_FULL_MS,
  EPHEMERAL_BURN_SPREAD_END,
} from '@meeshy/shared/utils/ephemeral-burn';

import { burnAlpha, burnFrontAt, burnWindFromOrientation } from './law';
import { createBurnRenderer, type BurnCanvas, type BurnGlLike } from './renderer';
import { startEphemeralBurn, type BurnEnv, type BurnFrame, type BurnRenderer } from './runner';
import { BURN_FRAGMENT_SOURCE } from './shader';
import { paintBubblePlan, planBubblePaint, type BubbleMeasure, type PaintCanvas2d } from './snapshot';
import { createBurnWindSource } from './wind';

describe('la courbe du feu — référence CPU du fragment', () => {
  test('à 0, la bulle est intacte partout : identité', () => {
    for (const along of [0, 0.25, 0.5, 0.75, 1]) {
      for (const noise of [0, 0.5, 1]) expect(burnAlpha({ along, noise, progress: 0 })).toBe(1);
    }
  });

  test('à 1, plus rien : transparent', () => {
    for (const along of [0, 0.5, 1]) expect(burnAlpha({ along, noise: 0.5, progress: 1 })).toBe(0);
  });

  test('à mi-course, le bord d’allumage a brûlé et le bord opposé tient encore : ni identité ni vide', () => {
    expect(burnAlpha({ along: 0.05, noise: 0.5, progress: 0.5 })).toBe(0);
    expect(burnAlpha({ along: 0.95, noise: 0.5, progress: 0.5 })).toBe(1);
  });

  test('le front avance sans jamais reculer, et a traversé la bulle à la fin de la propagation', () => {
    const samples = Array.from({ length: 41 }, (_, index) => burnFrontAt(index / 40));
    samples.slice(1).forEach((value, index) => expect(value).toBeGreaterThanOrEqual(samples[index] ?? 0));
    expect(burnFrontAt(0)).toBeLessThan(0);
    expect(burnFrontAt(EPHEMERAL_BURN_SPREAD_END)).toBeGreaterThan(1);
  });

  test('le fragment WebGL2 lit les mêmes bornes que la référence', () => {
    expect(BURN_FRAGMENT_SOURCE.startsWith('#version 300 es')).toBe(true);
    expect(BURN_FRAGMENT_SOURCE).toContain(`const float SPREAD_END = ${EPHEMERAL_BURN_SPREAD_END.toFixed(3)};`);
    for (const uniform of ['u_tex', 'u_progress', 'u_front', 'u_drift', 'u_seed', 'u_size', 'u_overhang']) expect(BURN_FRAGMENT_SOURCE).toContain(uniform);
  });
});

describe('le vent de l’appareil', () => {
  test('un roulis franc vers la droite pousse le vent à droite ; à plat, rien', () => {
    expect(burnWindFromOrientation({ gamma: 20 }) ?? 0).toBeGreaterThan(0);
    expect(burnWindFromOrientation({ gamma: -20 }) ?? 0).toBeLessThan(0);
    expect(burnWindFromOrientation({ gamma: 1 })).toBeNull();
    expect(burnWindFromOrientation({ gamma: null })).toBeNull();
  });

  test('jamais de demande d’autorisation : le capteur est écouté, pas réclamé', () => {
    const asked = { count: 0 };
    const listeners = new Set<(event: { readonly gamma: number | null }) => void>();
    const DeviceOrientationEvent = Object.assign(function DeviceOrientationEvent() {}, {
      requestPermission: async () => {
        asked.count += 1;
        return 'granted';
      },
    });
    const source = createBurnWindSource({
      DeviceOrientationEvent,
      addEventListener: (_type, listener) => void listeners.add(listener),
      removeEventListener: (_type, listener) => void listeners.delete(listener),
    });
    const seen: (number | null)[] = [];
    const stop = source.observe((raw) => seen.push(raw));
    for (const listener of listeners) listener({ gamma: 25 });
    expect(seen.at(-1) ?? 0).toBeGreaterThan(0);
    expect(source.last() ?? 0).toBeGreaterThan(0);
    stop?.();
    expect(listeners.size).toBe(0);
    expect(asked.count).toBe(0);
  });

  test('sans capteur, aucune écoute', () => {
    const source = createBurnWindSource({ addEventListener: () => undefined, removeEventListener: () => undefined });
    expect(source.observe(() => undefined)).toBeNull();
    expect(source.last()).toBeNull();
  });

  test('aucun fichier de la combustion n’appelle requestPermission', () => {
    const folder = new URL('.', import.meta.url).pathname;
    for (const name of readdirSync(folder).filter((file) => !file.includes('.test.'))) {
      expect(readFileSync(`${folder}${name}`, 'utf8')).not.toContain('requestPermission');
    }
  });
});

type Harness = {
  readonly env: BurnEnv;
  readonly frames: BurnFrame[];
  readonly queue: ((timestamp: number) => void)[];
  readonly stats: { disposed: number; created: number; cancelled: number };
  readonly wind: { emit: (raw: number | null) => void };
  readonly visibility: { emit: (visible: boolean) => void };
};

const harness = (o: { readonly gl?: boolean; readonly reduced?: boolean; readonly lastWind?: number | null } = {}): Harness => {
  const frames: BurnFrame[] = [];
  const queue: ((timestamp: number) => void)[] = [];
  const stats = { disposed: 0, created: 0, cancelled: 0 };
  const windListeners: ((raw: number | null) => void)[] = [];
  const visibleListeners: ((visible: boolean) => void)[] = [];
  const renderer: BurnRenderer = { render: (frame) => void frames.push(frame), dispose: () => void (stats.disposed += 1) };
  const env: BurnEnv = {
    reducedMotion: o.reduced ?? false,
    createRenderer: () => {
      stats.created += 1;
      return o.gl === false ? null : renderer;
    },
    raf: (callback) => queue.push(callback),
    cancelRaf: () => void (stats.cancelled += 1),
    observeVisibility: (onChange) => {
      visibleListeners.push(onChange);
      return () => undefined;
    },
    observeWind: (onRaw) => {
      windListeners.push(onRaw);
      return () => undefined;
    },
    lastWind: () => o.lastWind ?? null,
  };
  return {
    env,
    frames,
    queue,
    stats,
    wind: { emit: (raw) => windListeners.forEach((listener) => listener(raw)) },
    visibility: { emit: (visible) => visibleListeners.forEach((listener) => listener(visible)) },
  };
};

const tick = (h: Harness, timestamp: number): void => {
  const next = h.queue.shift();
  next?.(timestamp);
};

describe('la boucle de combustion — une file d’images faite à la main', () => {
  test('la première image est l’identité, la dernière le vide, puis plus aucune image n’est demandée', () => {
    const h = harness();
    const controller = startEphemeralBurn({ side: 'mine', durationMs: EPHEMERAL_BURN_FULL_MS }, h.env);
    expect(controller.backend).toBe('webgl2');
    tick(h, 1000);
    tick(h, 1000 + EPHEMERAL_BURN_FULL_MS / 2);
    tick(h, 1000 + EPHEMERAL_BURN_FULL_MS + 40);
    expect(h.frames.map((frame) => frame.progress)).toEqual([0, 0.5, 1]);
    expect(h.queue).toHaveLength(0);
  });

  test('sans geste, le front part du bord extérieur : mon message à droite, celui d’autrui à gauche', () => {
    const mine = harness();
    startEphemeralBurn({ side: 'mine', durationMs: 1200 }, mine.env);
    tick(mine, 0);
    expect(mine.frames[0]).toMatchObject({ front: 1, drift: EPHEMERAL_BURN_DEFAULT_WIND });

    const theirs = harness();
    startEphemeralBurn({ side: 'theirs', durationMs: 1200 }, theirs.env);
    tick(theirs, 0);
    expect(theirs.frames[0]).toMatchObject({ front: -1, drift: -EPHEMERAL_BURN_DEFAULT_WIND });
  });

  test('le front est figé à l’allumage ; la dérive suit le vent en direct', () => {
    const h = harness({ lastWind: -0.6 });
    startEphemeralBurn({ side: 'mine', durationMs: 1200 }, h.env);
    tick(h, 0);
    h.wind.emit(0.9);
    tick(h, 300);
    expect(h.frames.map((frame) => frame.front)).toEqual([-1, -1]);
    expect(h.frames.map((frame) => frame.drift)).toEqual([-0.6, 0.9]);
  });

  test('sans WebGL2 : le repli CSS joue, rien ne tourne', () => {
    const h = harness({ gl: false });
    expect(startEphemeralBurn({ side: 'mine', durationMs: 1200 }, h.env).backend).toBe('css');
    expect(h.queue).toHaveLength(0);
  });

  test('« Réduire les animations » : le fondu, aucun contexte créé', () => {
    const h = harness({ reduced: true });
    expect(startEphemeralBurn({ side: 'mine', durationMs: 250 }, h.env).backend).toBe('none');
    expect(h.stats.created).toBe(0);
  });

  test('hors écran, aucune image ; de retour, le feu reprend où l’horloge en est', () => {
    const h = harness();
    startEphemeralBurn({ side: 'mine', durationMs: 1000 }, h.env);
    tick(h, 0);
    h.visibility.emit(false);
    expect(h.stats.cancelled).toBe(1);
    h.queue.length = 0;
    h.visibility.emit(true);
    tick(h, 750);
    expect(h.frames.at(-1)?.progress).toBe(0.75);
  });

  test('le démontage libère le contexte et coupe la file', () => {
    const h = harness();
    const controller = startEphemeralBurn({ side: 'mine', durationMs: 1200 }, h.env);
    controller.dispose();
    controller.dispose();
    expect(h.stats.disposed).toBe(1);
    expect(h.stats.cancelled).toBe(1);
  });
});

describe('la bulle redessinée — la texture du shader', () => {
  test('le fond d’abord (rectangle arrondi), puis le texte à ses boîtes de ligne, relatifs à la rangée', () => {
    const text = { nodeType: 3, data: 'Bonjour toi' } as unknown as Text;
    const bubble = { nodeType: 1, tagName: 'DIV', childNodes: [text] } as unknown as Element;
    const root = { nodeType: 1, tagName: 'DIV', childNodes: [bubble] } as unknown as Element;
    const measure: BubbleMeasure = {
      rectOf: (element) => (element === root ? { x: 100, y: 200, width: 300, height: 60 } : { x: 120, y: 205, width: 200, height: 50 }),
      styleOf: (element) => ({ backgroundColor: element === bubble ? 'rgb(99, 102, 241)' : 'rgba(0, 0, 0, 0)', backgroundImage: 'none', radius: 18, color: 'rgb(255, 255, 255)', font: '400 16px sans-serif', hidden: false }),
      wordBoxes: () => [
        { text: 'Bonjour', box: { x: 130, y: 215, width: 60, height: 20 } },
        { text: 'toi', box: { x: 130, y: 235, width: 24, height: 20 } },
      ],
    };
    expect(planBubblePaint(root, measure)).toEqual([
      { kind: 'box', x: 20, y: 5, width: 200, height: 50, radius: 18, color: 'rgb(99, 102, 241)' },
      { kind: 'text', text: 'Bonjour', x: 30, y: 25, font: '400 16px sans-serif', color: 'rgb(255, 255, 255)' },
      { kind: 'text', text: 'toi', x: 30, y: 45, font: '400 16px sans-serif', color: 'rgb(255, 255, 255)' },
    ]);
  });

  test('un dégradé se peint de sa première couleur ; un média d’une autre origine, comme un bloc du fond', () => {
    const img = { nodeType: 1, tagName: 'IMG', childNodes: [] } as unknown as Element;
    const bubble = { nodeType: 1, tagName: 'DIV', childNodes: [img] } as unknown as Element;
    const root = { nodeType: 1, tagName: 'DIV', childNodes: [bubble] } as unknown as Element;
    const measure: BubbleMeasure = {
      rectOf: (element) => (element === root ? { x: 0, y: 0, width: 300, height: 200 } : element === bubble ? { x: 10, y: 0, width: 200, height: 200 } : { x: 14, y: 4, width: 192, height: 150 }),
      styleOf: (element) => ({ backgroundColor: 'rgba(0, 0, 0, 0)', backgroundImage: element === bubble ? 'linear-gradient(135deg, rgb(10, 20, 30) 0%, rgb(40, 50, 60) 100%)' : 'none', radius: element === img ? 12 : 18, color: 'rgb(0, 0, 0)', font: '16px serif', hidden: false }),
      wordBoxes: () => [],
    };
    expect(planBubblePaint(root, measure)).toEqual([
      { kind: 'box', x: 10, y: 0, width: 200, height: 200, radius: 18, color: 'rgb(10, 20, 30)' },
      { kind: 'box', x: 14, y: 4, width: 192, height: 150, radius: 12, color: 'rgb(10, 20, 30)' },
    ]);
  });

  test('ce qui ne se voit pas ne se redessine pas', () => {
    const text = { nodeType: 3, data: 'secret' } as unknown as Text;
    const hidden = { nodeType: 1, tagName: 'SPAN', childNodes: [text] } as unknown as Element;
    const root = { nodeType: 1, tagName: 'DIV', childNodes: [hidden] } as unknown as Element;
    const measure: BubbleMeasure = {
      rectOf: () => ({ x: 0, y: 0, width: 100, height: 20 }),
      styleOf: (element) => ({ backgroundColor: 'rgb(1, 2, 3)', backgroundImage: 'none', radius: 0, color: 'rgb(0, 0, 0)', font: '16px serif', hidden: element === hidden }),
      wordBoxes: () => [{ text: 'secret', box: { x: 0, y: 0, width: 40, height: 20 } }],
    };
    expect(planBubblePaint(root, measure)).toEqual([{ kind: 'box', x: 0, y: 0, width: 100, height: 20, radius: 0, color: 'rgb(1, 2, 3)' }]);
  });

  test('la peinture décale chaque opération de la marge et l’échelle au rapport de pixels', () => {
    const calls: string[] = [];
    const ctx: PaintCanvas2d = {
      fillStyle: '',
      font: '',
      textBaseline: 'alphabetic',
      setTransform: (a, _b, _c, d, e, f) => void calls.push(`transform ${a} ${d} ${e} ${f}`),
      beginPath: () => void calls.push('beginPath'),
      roundRect: (x, y, w, h, r) => void calls.push(`roundRect ${x} ${y} ${w} ${h} ${String(r)}`),
      rect: () => void calls.push('rect'),
      fill: () => void calls.push('fill'),
      fillText: (text, x, y) => void calls.push(`fillText ${text} ${x} ${y}`),
    };
    paintBubblePlan(ctx, [
      { kind: 'box', x: 0, y: 0, width: 10, height: 10, radius: 4, color: 'red' },
      { kind: 'text', text: 'a', x: 1, y: 2, font: '16px serif', color: 'blue' },
    ], { ratio: 2, offsetX: 24, offsetY: 48 });
    expect(calls).toEqual(['transform 2 2 48 96', 'beginPath', 'roundRect 0 0 10 10 4', 'fill', 'fillText a 1 2']);
  });
});

type FakeGlLog = { readonly calls: string[]; readonly uniforms: Record<string, readonly number[]>; lost: number };

const fakeBurnGl = (o: { readonly failCompile?: boolean } = {}): { readonly gl: BurnGlLike; readonly log: FakeGlLog } => {
  const log: FakeGlLog = { calls: [], uniforms: {}, lost: 0 };
  const note = (name: string): void => void log.calls.push(name);
  const nameOf = (location: object | null): string => (location as { name: string }).name;
  const gl: BurnGlLike = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    TRIANGLES: 5,
    COLOR_BUFFER_BIT: 6,
    BLEND: 7,
    ONE: 8,
    ONE_MINUS_SRC_ALPHA: 9,
    TEXTURE_2D: 10,
    TEXTURE0: 11,
    RGBA: 12,
    UNSIGNED_BYTE: 13,
    TEXTURE_MIN_FILTER: 14,
    TEXTURE_MAG_FILTER: 15,
    TEXTURE_WRAP_S: 16,
    TEXTURE_WRAP_T: 17,
    LINEAR: 18,
    CLAMP_TO_EDGE: 19,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 20,
    createShader: () => ({}),
    shaderSource: () => undefined,
    compileShader: () => undefined,
    getShaderParameter: () => !(o.failCompile ?? false),
    getShaderInfoLog: () => null,
    deleteShader: () => undefined,
    createProgram: () => ({}),
    attachShader: () => undefined,
    linkProgram: () => undefined,
    getProgramParameter: () => true,
    deleteProgram: () => note('deleteProgram'),
    useProgram: () => undefined,
    getUniformLocation: (_program, name) => ({ name }),
    uniform1f: (location, value) => void (log.uniforms[nameOf(location)] = [value]),
    uniform2f: (location, x, y) => void (log.uniforms[nameOf(location)] = [x, y]),
    uniform4f: (location, x, y, z, w) => void (log.uniforms[nameOf(location)] = [x, y, z, w]),
    uniform1i: (location, value) => void (log.uniforms[nameOf(location)] = [value]),
    createVertexArray: () => ({}),
    bindVertexArray: () => undefined,
    deleteVertexArray: () => note('deleteVertexArray'),
    viewport: (x, y, w, h) => void log.calls.push(`viewport ${x} ${y} ${w} ${h}`),
    clearColor: () => undefined,
    clear: () => note('clear'),
    enable: () => undefined,
    blendFunc: () => undefined,
    drawArrays: () => note('drawArrays'),
    getExtension: () => ({ loseContext: () => void (log.lost += 1) }),
    createTexture: () => ({}),
    bindTexture: () => undefined,
    activeTexture: () => undefined,
    texParameteri: () => undefined,
    pixelStorei: () => note('pixelStorei'),
    texImage2D: () => note('texImage2D'),
    deleteTexture: () => note('deleteTexture'),
  };
  return { gl, log };
};

const burnCanvas = (gl: BurnGlLike | null): BurnCanvas => ({ width: 0, height: 0, getContext: () => gl });

describe('le moteur WebGL2 de la combustion', () => {
  const texture = {} as TexImageSource;
  const geometry = { width: 348, height: 108, ratio: 2, overhang: { left: 24, top: 48, right: 24, bottom: 0 }, seed: 0.42 };

  test('sans WebGL2, ou sans programme compilé : null, le repli CSS joue', () => {
    expect(createBurnRenderer(burnCanvas(null), texture, geometry)).toBeNull();
    expect(createBurnRenderer(burnCanvas(fakeBurnGl({ failCompile: true }).gl), texture, geometry)).toBeNull();
  });

  test('la bulle est téléversée UNE fois, en alpha prémultiplié ; chaque image ne pose que des uniformes', () => {
    const { gl, log } = fakeBurnGl();
    const renderer = createBurnRenderer(burnCanvas(gl), texture, geometry);
    renderer?.render({ progress: 0.3, front: -1, drift: -0.5 });
    renderer?.render({ progress: 0.6, front: -1, drift: 0.2 });
    expect(log.calls.filter((call) => call === 'texImage2D')).toHaveLength(1);
    expect(log.calls).toContain('viewport 0 0 696 216');
    expect(log.uniforms).toMatchObject({ u_progress: [0.6], u_front: [-1], u_drift: [0.2], u_seed: [0.42], u_size: [348, 108], u_overhang: [24, 48, 24, 0], u_tex: [0] });
  });

  test('dispose libère texture, programme et contexte, une seule fois', () => {
    const { gl, log } = fakeBurnGl();
    const renderer = createBurnRenderer(burnCanvas(gl), texture, geometry);
    renderer?.dispose();
    renderer?.dispose();
    renderer?.render({ progress: 0.5, front: 1, drift: 0 });
    expect(log.calls.filter((call) => call === 'deleteTexture')).toHaveLength(1);
    expect(log.lost).toBe(1);
    expect(log.calls).not.toContain('drawArrays');
  });
});
