import { useState } from 'react';

export function usePopsOn<T>(value: T): number {
  const [seen, setSeen] = useState({ value, pops: 0 });
  if (!Object.is(seen.value, value)) {
    const next = { value, pops: seen.pops + 1 };
    setSeen(next);
    return next.pops;
  }
  return seen.pops;
}

export function usePops(lit: boolean): number {
  return usePopsOn(lit);
}
