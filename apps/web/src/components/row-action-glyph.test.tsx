import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { RowActionGlyph } from './row-actions';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const render = (glyph: 'envelopeOpen' | 'envelopeBadge'): string => {
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(<RowActionGlyph glyph={glyph} size={16} />));
  const markup = host.innerHTML;
  act(() => root.unmount());
  return markup;
};

describe('RowActionGlyph — « Non lu » se dessine en enveloppe fermée à pastille (#21704)', () => {
  test('la pastille se pose sur une enveloppe fermée, distincte de l’enveloppe ouverte', () => {
    const badge = render('envelopeBadge');
    expect(badge).toContain('<circle');
    expect(badge).not.toBe(render('envelopeOpen'));
  });
});
