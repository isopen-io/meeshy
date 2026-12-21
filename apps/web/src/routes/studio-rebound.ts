import { useState } from 'react';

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

export function playStudioRebound(node: Element | null): void {
  if (node === null) return;
  node.classList.remove(REBOUND);
  const raise = () => {
    node.classList.add(REBOUND);
    node.addEventListener('animationend', () => node.classList.remove(REBOUND), { once: true });
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(raise);
  else raise();
}
