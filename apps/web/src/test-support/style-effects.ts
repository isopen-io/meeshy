import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const STYLES = fileURLToPath(new URL('../styles', import.meta.url));

const sheets = (): readonly string[] =>
  readdirSync(STYLES)
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(join(STYLES, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));

type Block = { readonly prelude: string; readonly body: string };

const closingBrace = (css: string, open: number): number => {
  let depth = 0;
  for (let index = open; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    if (css[index] === '}') depth -= 1;
    if (depth === 0) return index;
  }
  return css.length;
};

const topLevelBlocks = (css: string): readonly Block[] => {
  const found: Block[] = [];
  let rest = css;
  for (let open = rest.indexOf('{'); open >= 0; open = rest.indexOf('{')) {
    const close = closingBrace(rest, open);
    found.push({ prelude: rest.slice(0, open).split(/[;}]/).at(-1)?.trim() ?? '', body: rest.slice(open + 1, close) });
    rest = rest.slice(close + 1);
  }
  return found;
};

const PLAYS_UNLESS_REDUCED = /^@media\s*\(\s*prefers-reduced-motion:\s*no-preference\s*\)$/;

const withMotionBlocks = (found: readonly Block[]): readonly Block[] =>
  found.flatMap((block) => (PLAYS_UNLESS_REDUCED.test(block.prelude) ? [block, ...withMotionBlocks(topLevelBlocks(block.body))] : [block]));

let cached: readonly Block[] | null = null;
const blocks = (): readonly Block[] => (cached ??= sheets().flatMap((css) => withMotionBlocks(topLevelBlocks(css))));

const pressingUtilities = (): ReadonlySet<string> => {
  const utilities = new Map(
    blocks()
      .filter((block) => block.prelude.startsWith('@utility '))
      .map((block) => [block.prelude.slice('@utility '.length).trim(), block.body] as const),
  );
  const presses = (name: string, seen: ReadonlySet<string>): boolean => {
    const body = utilities.get(name);
    if (body === undefined || seen.has(name)) return false;
    if (/:active[^{]*\{[^}]*\bscale:\s*var/.test(body)) return true;
    const applied = [...body.matchAll(/@apply\s+([^;]+);/g)].flatMap((match) => (match[1] ?? '').trim().split(/\s+/));
    return applied.some((other) => presses(other, new Set([...seen, name])));
  };
  return new Set([...utilities.keys()].filter((name) => presses(name, new Set())));
};

export function pressEffectOf(element: Element | null | undefined): 'scale' | 'opacity' | 'scale-and-opacity' | null {
  if (element === null || element === undefined) return null;
  const tokens = [...element.classList];
  const pressing = pressingUtilities();
  const scales = tokens.some((token) => pressing.has(token) || token.startsWith('active:scale-'));
  const fades = tokens.some((token) => token.startsWith('active:opacity-'));
  if (scales) return fades ? 'scale-and-opacity' : 'scale';
  return fades ? 'opacity' : null;
}

const satisfies = (element: Element, selector: string): boolean => {
  try {
    return element.matches(selector);
  } catch {
    return false;
  }
};

export function entranceAnimationOf(element: Element | null | undefined): string | null {
  if (element === null || element === undefined) return null;
  const keyframes = new Set(
    blocks()
      .filter((block) => block.prelude.startsWith('@keyframes '))
      .map((block) => block.prelude.slice('@keyframes '.length).trim()),
  );
  const played = blocks()
    .filter((block) => !block.prelude.startsWith('@'))
    .filter((block) => satisfies(element, block.prelude))
    .flatMap((block) => [...block.body.matchAll(/(?:^|;|\s)animation:\s*([\w-]+)/g)].map((match) => match[1] ?? ''))
    .filter((name) => keyframes.has(name));
  return played[0] ?? null;
}

const utilityBodies = (): ReadonlyMap<string, string> =>
  new Map(
    blocks()
      .filter((block) => block.prelude.startsWith('@utility '))
      .map((block) => [block.prelude.slice('@utility '.length).trim(), block.body] as const),
  );

export function transitionedPropertiesOf(element: Element | null | undefined): readonly string[] {
  if (element === null || element === undefined) return [];
  const utilities = utilityBodies();
  const declared = [...element.classList].flatMap((token) => {
    const body = utilities.get(token);
    if (body === undefined) return [];
    const transition = /(?:^|;|\s)transition:\s*([^;]+);/.exec(body)?.[1] ?? '';
    return transition.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '').filter((name) => name !== '');
  });
  return [...new Set(declared)];
}
