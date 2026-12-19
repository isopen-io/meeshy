import { useRef } from 'react';

type Memory = { readonly key: string; readonly seen: ReadonlySet<string>; readonly fresh: ReadonlySet<string> };

const NONE: ReadonlySet<string> = new Set();

export function nextFreshReactions(memory: Memory | null, key: string, glyphs: readonly string[]): Memory {
  if (memory === null || memory.key !== key) return { key, seen: new Set(glyphs), fresh: NONE };
  const appeared = glyphs.filter((glyph) => !memory.seen.has(glyph));
  const kept = [...memory.fresh].filter((glyph) => glyphs.includes(glyph));
  if (appeared.length === 0 && kept.length === memory.fresh.size && glyphs.length === memory.seen.size) return memory;
  return { key, seen: new Set(glyphs), fresh: new Set([...kept, ...appeared]) };
}

export function useFreshReactions(key: string, glyphs: readonly string[]): ReadonlySet<string> {
  const memory = useRef<Memory | null>(null);
  memory.current = nextFreshReactions(memory.current, key, glyphs);
  return memory.current.fresh;
}
