import { useEffect, useRef, useState, type RefObject } from 'react';

import { impact } from '@/lib/view/haptics';

const REBOUND = 'studio-rebound';
const AGAIN = 'studio-rebound-again';

type Rises = { readonly active: boolean; readonly rises: number };

const classOf = ({ active, rises }: Rises): string => {
  if (!active || rises === 0) return '';
  return rises % 2 === 1 ? REBOUND : `${REBOUND} ${AGAIN}`;
};

export function useRiseRebound(active: boolean): string {
  const [seen, setSeen] = useState<Rises>({ active, rises: 0 });
  if (seen.active === active) return classOf(seen);
  const next = { active, rises: seen.rises + (active ? 1 : 0) };
  setSeen(next);
  return classOf(next);
}

type ReboundTarget = Element | null | (() => Element | null);

export function playStudioRebound(target: ReboundTarget): void {
  if (target !== null && typeof target !== 'function') target.classList.remove(REBOUND);
  const raise = () => {
    const node = typeof target === 'function' ? target() : target;
    if (node === null) return;
    node.classList.add(REBOUND);
    node.addEventListener('animationend', () => node.classList.remove(REBOUND), { once: true });
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(raise);
  else raise();
}

export function cueStudioPublish(): void {
  playStudioRebound(typeof document === 'undefined' ? null : document.querySelector('[data-publish-split]'));
  impact('medium');
}

type Arrivals = { readonly scope: string; readonly ids: ReadonlySet<string> };

const sceneObjectBody = (id: string): string => `[data-scene-object-id="${CSS.escape(id)}"] > [data-scene-object-body]`;

export function useArrivalRebound(
  root: RefObject<HTMLElement | null>,
  scope: string,
  ids: readonly string[],
  selectorOf: (id: string) => string = sceneObjectBody,
): void {
  const seen = useRef<Arrivals | null>(null);
  const key = ids.join('\n');
  useEffect(() => {
    const previous = seen.current;
    seen.current = { scope, ids: new Set(ids) };
    if (previous === null || previous.scope !== scope) return;
    ids
      .filter((id) => !previous.ids.has(id))
      .forEach((id) => playStudioRebound(() => root.current?.querySelector(selectorOf(id)) ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, key]);
}

export function useCapsuleArrival(offered: boolean): void {
  const previous = useRef(offered);
  useEffect(() => {
    const was = previous.current;
    previous.current = offered;
    if (was || !offered || typeof document === 'undefined') return;
    playStudioRebound(() => document.querySelector('[data-publish-split]'));
  }, [offered]);
}
