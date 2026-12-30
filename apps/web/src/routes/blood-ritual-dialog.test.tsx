import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { HttpTransport } from '@/lib/api/http';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { INITIAL_RITUAL, reduceRitual, type RitualEvent, type RitualState } from '@/lib/relations/blood-ritual';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BloodRitualBody, BloodRitualDialog } from './blood-ritual-dialog';

/**
 * LE RITUEL DU SANG, APPUI ET MOUVEMENT (#18321) — les boutons pleins
 * s'enfoncent à l'appui, l'anneau change de remplissage sur une durée et une
 * courbe nommées, et chaque changement d'étape entre en fondu : le corps est
 * remonté à la clé de l'étape.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(unmountAll);

const noop = () => undefined;
const play = (...events: readonly RitualEvent[]): RitualState => events.reduce(reduceRitual, INITIAL_RITUAL);
const body = (state: RitualState): string => renderToStaticMarkup(<BloodRitualBody language="fr" name="Ada" state={state} dispatch={noop} onClose={noop} />);

describe('les boutons pleins s’enfoncent', () => {
  test('« Continuer » porte l’appui', () => {
    expect(body(INITIAL_RITUAL)).toMatch(/data-ritual-continue[^>]*btn-press/);
  });

  test('« Ouvrir » porte l’appui', () => {
    expect(body(play({ type: 'proceed' }))).toMatch(/data-ritual-open[^>]*btn-press/);
  });

  test('l’issue — « Réessayer » et « Fermer » — porte l’appui', () => {
    const lapsed = play({ type: 'proceed' }, { type: 'open-requested', online: true }, { type: 'opened', token: 't', holdWindowMs: null }, { type: 'other-progress', token: 't', stage: 'lapsed' });
    expect(body(lapsed)).toMatch(/data-ritual-outcome-action="retry"[^>]*btn-press/);
    const completed = play({ type: 'proceed' }, { type: 'open-requested', online: true }, { type: 'opened', token: 't', holdWindowMs: null }, { type: 'other-completed', token: 't' });
    expect(body(completed)).toMatch(/data-ritual-outcome-action="close"[^>]*btn-press/);
  });
});

describe('l’anneau change de remplissage sur une durée nommée', () => {
  test('aucune durée ni courbe littérale : la trace vit sur --motion-reduced', () => {
    const html = body(play({ type: 'proceed' }, { type: 'open-requested', online: true }, { type: 'opened', token: 't', holdWindowMs: null }));
    expect(html).toContain('stroke-dashoffset');
    expect(html).not.toContain('300ms');
    expect(html).not.toContain('ease-out');
    expect(html).toContain('var(--motion-reduced-duration)');
    expect(html).toContain('var(--motion-reduced)');
  });
});

describe('un changement d’étape entre en fondu', () => {
  test('le corps est remonté à la clé de l’étape, dans un fondu', async () => {
    const transport = (async () => ({ ok: true, data: { token: 'jeton', holdWindowMs: 15000 } })) as unknown as HttpTransport;
    transport.request = (async () => ({ ok: true, data: { token: 'jeton', holdWindowMs: 15000 } })) as HttpTransport['request'];
    await mount(<BloodRitualDialog language="fr" userId="u-ada" name="Ada" onFinished={noop} deps={{ source: 'gateway', transport }} />);
    const before = document.querySelector<HTMLButtonElement>('[data-ritual-continue]')?.parentElement;
    expect(before).not.toBeNull();
    await click(document.querySelector<HTMLButtonElement>('[data-ritual-continue]'));
    await settle();
    const after = document.querySelector<HTMLButtonElement>('[data-ritual-open]')?.parentElement;
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    expect(after?.classList.contains('kit-fade-in')).toBe(true);
  });
});
