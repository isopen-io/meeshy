import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadAccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';

import { PasswordStrength } from './password-strength';

beforeAll(async () => {
  await loadAccountRecoveryCatalog('fr');
});

const host = globalThis as unknown as { window?: unknown };
const before = host.window;

afterAll(() => {
  host.window = before;
});

function withMotionPreference(reduce: boolean, render: () => string): string {
  const saved = host.window;
  host.window = { matchMedia: (query: string) => ({ matches: reduce && query.includes('reduce'), media: query }) };
  try {
    return render();
  } finally {
    host.window = saved;
  }
}

describe('la jauge de force du mot de passe', () => {
  test('mouvement réduit : les segments se remplissent sans transition', () => {
    const html = withMotionPreference(true, () => renderToStaticMarkup(<PasswordStrength language="fr" password="Abcdef12!" />));
    expect(html).toContain('data-strength-segment="on"');
    expect(html).not.toContain('transition:');
  });

  test('mouvement permis : le remplissage glisse sur transform et opacity', () => {
    const html = withMotionPreference(false, () => renderToStaticMarkup(<PasswordStrength language="fr" password="Abcdef12!" />));
    expect(html).toContain('transition:transform');
  });
});
