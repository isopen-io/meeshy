import type { CSSProperties } from 'react';

import { translateRecovery } from '@/lib/i18n-account-recovery-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';

const SYMBOLS = '!@#$%^&*()_+-=[]{}|;:,.<>?';

const LEVELS = ['veryWeak', 'weak', 'medium', 'good', 'strong', 'excellent'] as const;

const SEGMENTS = [0, 1, 2, 3, 4] as const;

export function passwordStrength(password: string): number {
  const criteria = [
    password.length >= 8,
    password.length >= 12,
    /\p{Lu}/u.test(password),
    /\p{Ll}/u.test(password),
    /\p{Nd}/u.test(password),
    [...password].some((character) => SYMBOLS.includes(character)),
  ];
  return Math.min(criteria.filter(Boolean).length, 5);
}

function toneOf(score: number): string {
  if (score <= 1) return 'var(--ios-error)';
  if (score <= 3) return 'var(--ios-warning)';
  return 'var(--ios-success)';
}

const FILL_MOTION: CSSProperties = {
  transition: 'transform var(--motion-rise-duration, 360ms) var(--motion-rise, ease-out), opacity var(--motion-rise-duration, 360ms) ease-out',
};

export function PasswordStrength({ language, password }: { readonly language: InterfaceLanguage; readonly password: string }) {
  const score = passwordStrength(password);
  const tone = toneOf(score);
  const level = LEVELS[score] ?? 'veryWeak';
  const motion = prefersReducedMotion() ? null : FILL_MOTION;
  return (
    <div data-password-strength className="grid gap-1.5">
      <div aria-hidden="true" className="flex gap-1">
        {SEGMENTS.map((index) => {
          const on = password.length > 0 && index < score;
          return (
            <span
              key={index}
              data-strength-segment={on ? 'on' : 'off'}
              className="relative h-1 flex-1 overflow-hidden rounded-full"
              style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 25%, transparent)' }}
            >
              <span
                className="absolute inset-0 rounded-full origin-left rtl:origin-right"
                style={{ ...motion, backgroundColor: tone, transform: on ? 'scaleX(1)' : 'scaleX(0)', opacity: on ? 1 : 0 }}
              />
            </span>
          );
        })}
      </div>
      <p aria-live="polite" className="text-caption font-semibold" style={{ color: tone, minHeight: '1lh' }}>
        {password.length > 0 ? translateRecovery(language, `recovery.reset.strength.${level}`) : ''}
      </p>
    </div>
  );
}
