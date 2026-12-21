import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { createPillAnnouncementStore, type PillAnnouncement, type PillAnnouncementStoreApi } from '@/lib/view/sync-pill-announcements';
import { SYNC_PILL_DEFAULTS, type SyncPillPreferences } from '@/lib/view/sync-pill-filter';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PillAnnouncementBody, useShownPillAnnouncement } from './sync-pill-announcement';

/**
 * LA PASTILLE FAIT DÉFILER SES ANNONCES, PUIS DISPARAÎT (#14147) — chaque annonce parle son temps puis cède ; une
 * pastille qui dit plus urgent (un envoi échoué) retient l'annonce sans la dire.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const said = (overrides: Partial<PillAnnouncement> = {}): PillAnnouncement => ({
  id: 'a1',
  key: 'battery:ada',
  text: 'Ada : batterie critique (4 %)',
  tone: 'alert',
  icon: { kind: 'battery', level: 4, charging: false },
  at: Date.now(),
  ...overrides,
});

function Probe({
  store,
  suppressed,
  preferences = SYNC_PILL_DEFAULTS,
}: {
  readonly store: PillAnnouncementStoreApi;
  readonly suppressed: boolean;
  readonly preferences?: SyncPillPreferences;
}) {
  const shown = useShownPillAnnouncement({ store, suppressed, preferences });
  return shown === null ? <p data-probe="none" /> : <PillAnnouncementBody announcement={shown} />;
}

const wait = (ms: number) => act(async () => new Promise((resolve) => setTimeout(resolve, ms)));

describe('le défilement', () => {
  test('l’annonce se dit, avec sa batterie dessinée, puis la file se vide', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said());
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-sync-pill="announcement"]')?.textContent).toBe('Ada : batterie critique (4 %)');
    expect(host.querySelector('[data-battery-glyph]')).not.toBeNull();
    await act(async () => store.getState().retire('a1'));
    expect(host.querySelector('[data-probe="none"]')).not.toBeNull();
  });

  test('le téléphone injoignable d’un proche se dit avec un téléphone barré, son retour avec un téléphone entier (#18737)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'phone:ada', text: 'Ada a un téléphone injoignable depuis 14:10', icon: { kind: 'phone', reachable: false } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-phone-glyph="unreachable"]')).not.toBeNull();
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    await act(async () => store.getState().announce(said({ id: 'a2', key: 'phone:ada', text: 'Ada est de nouveau joignable', tone: 'good', icon: { kind: 'phone', reachable: true } })));
    expect(host.querySelector('[data-phone-glyph="reachable"]')).not.toBeNull();
  });

  test('l’alerte d’inactivité d’un Sang se dit avec un sablier, son retour avec une coche (#18738)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'inactivity:jacques', text: 'Jacques n’a pas répondu à « Tout va bien ? »', icon: { kind: 'inactivity', responded: false } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-inactivity-glyph="alert"]')).not.toBeNull();
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    await act(async () => store.getState().announce(said({ id: 'a2', key: 'inactivity:jacques', text: 'Jacques va bien', tone: 'good', icon: { kind: 'inactivity', responded: true } })));
    expect(host.querySelector('[data-inactivity-glyph="responded"]')).not.toBeNull();
  });

  test('« en appel » se dit avec un combiné, la fin avec un combiné raccroché (#18753)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'call:jacques', text: 'Jacques est en appel', tone: 'good', icon: { kind: 'call', active: true } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-call-glyph="active"]')).not.toBeNull();
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    await act(async () => store.getState().announce(said({ id: 'a2', key: 'call:jacques', text: 'Jacques a raccroché', tone: 'good', icon: { kind: 'call', active: false } })));
    expect(host.querySelector('[data-call-glyph="ended"]')).not.toBeNull();
  });

  test('un Ami qui change de fuseau se dit avec un cadran (#18739)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'local-time:awa', text: 'Awa est maintenant à l’heure de Tokyo', tone: 'good', icon: { kind: 'clock' } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-local-time-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    expect(host.textContent).toContain('Awa est maintenant à l’heure de Tokyo');
  });

  test('une chute détectée se dit avec une silhouette, le retour avec une coche (#18748)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'fall:awa', text: 'Une chute a été détectée sur la montre de Awa', icon: { kind: 'fall', responded: false } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-fall-glyph="detected"]')).not.toBeNull();
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    await act(async () => store.getState().announce(said({ id: 'a2', key: 'fall:awa', text: 'Awa va bien', tone: 'good', icon: { kind: 'fall', responded: true } })));
    expect(host.querySelector('[data-fall-glyph="responded"]')).not.toBeNull();
  });

  test('un SOS se dit avec son signal, sa fin avec une coche (#14148)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'sos:awa', text: 'Awa a lancé un SOS', icon: { kind: 'sos', ended: false } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-sos-glyph="active"]')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    await act(async () => store.getState().announce(said({ id: 'a2', key: 'sos:awa', text: 'Awa a terminé son SOS', tone: 'good', icon: { kind: 'sos', ended: true } })));
    expect(host.querySelector('[data-sos-glyph="ended"]')).not.toBeNull();
  });

  test('un Sang qui ne se sent pas bien se dit avec la main tendue, jamais la batterie (#18749)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'unwell:awa', text: 'Awa ne se sent pas bien', tone: 'warn', icon: { kind: 'unwell' } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-unwell-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    expect(host.textContent).toContain('Awa ne se sent pas bien');
  });

  test('un Ami dispo pour un appel se dit avec le combiné coché, jamais la batterie (#18743)', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'call-availability:awa', text: 'Awa est dispo pour un appel', tone: 'good', icon: { kind: 'callAvailability' } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-call-availability-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    expect(host.querySelector('[data-battery-glyph]')).toBeNull();
    expect(host.textContent).toContain('Awa est dispo pour un appel');
  });

  test('retenue tant que la pastille dit plus urgent', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said());
    const host = await mount(<Probe store={store} suppressed />);
    expect(host.querySelector('[data-sync-pill="announcement"]')).toBeNull();
    expect(store.getState().queue).toHaveLength(1);
  });

  test('une annonce périmée quitte la file sans être dite', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ at: Date.now() - 60_000 }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    await wait(0);
    expect(host.querySelector('[data-sync-pill="announcement"]')).toBeNull();
    expect(store.getState().queue).toEqual([]);
  });
});

describe('les familles et leurs réglages (#25339)', () => {
  test('une alerte d’un proche se dit même quand la pastille a plus urgent à dire', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'fall:ada', text: 'Ada est peut-être tombée', icon: { kind: 'fall', responded: false } }));
    const host = await mount(<Probe store={store} suppressed />);
    expect(host.querySelector('[data-sync-pill-announcement="fall:ada"]')).not.toBeNull();
  });

  test('l’alerte passe devant une annonce arrivée avant elle', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said());
    store.getState().announce(said({ id: 'a2', key: 'sos:ada', text: 'Ada a déclenché un SOS', icon: { kind: 'sos', ended: false } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-sync-pill-announcement="sos:ada"]')).not.toBeNull();
  });

  test('une famille coupée ne se dit pas, et ne garde pas la pastille armée', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said());
    const host = await mount(<Probe store={store} suppressed={false} preferences={{ ...SYNC_PILL_DEFAULTS, showsCloseOnes: false }} />);
    expect(host.querySelector('[data-probe="none"]')).not.toBeNull();
    expect(store.getState().queue).toEqual([]);
  });

  test('l’acte du Jeu se dit avec son trophée et sa marque d’acte', async () => {
    const store = createPillAnnouncementStore();
    store.getState().announce(said({ key: 'game.actAdvance', text: 'Acte II · 3 sur 5', tone: 'good', icon: { kind: 'game', difficulty: 'medium' } }));
    const host = await mount(<Probe store={store} suppressed={false} />);
    expect(host.querySelector('[data-act-advance="medium"]')?.textContent).toBe('Acte II · 3 sur 5');
  });
});
