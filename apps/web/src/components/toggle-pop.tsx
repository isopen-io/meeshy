import type { ReactNode } from 'react';

import '@/styles/kit-motion.css';

import { usePopsOn } from '@/lib/view/use-pops';

export function TogglePop({ lit, className = '', children }: { readonly lit: boolean; readonly className?: string; readonly children: ReactNode }) {
  return <PopOn value={lit} className={className}>{children}</PopOn>;
}

export function PopOn<T>({ value, className = '', children }: { readonly value: T; readonly className?: string; readonly children: ReactNode }) {
  const pops = usePopsOn(value);
  return (
    <span key={pops} className={`${className} ${pops === 0 ? '' : 'kit-toggle-pop'}`.trim()}>
      {children}
    </span>
  );
}

export function RollingCount({ value, className = '' }: { readonly value: number; readonly className?: string }) {
  const pops = usePopsOn(value);
  if (value <= 0) return null;
  return (
    <span key={value} className={`${className} inline-block ${pops === 0 ? '' : 'kit-count-roll'}`.trim()}>
      {value}
    </span>
  );
}

export function RollOn<T>({ value, className = 'inline-block', children }: { readonly value: T; readonly className?: string; readonly children: ReactNode }) {
  const pops = usePopsOn(value);
  return (
    <span key={pops} className={`${className} ${pops === 0 ? '' : 'kit-count-roll'}`.trim()}>
      {children}
    </span>
  );
}
