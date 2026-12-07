import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { createSharedLocationSharingCenter, type SharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileShareLocationRow, ProfileShareLocationRowView } from './user-profile-share-location';

/**
 * **PARTAGER MA POSITION DEPUIS LA FICHE D'UN AMI** (#18345, iso `ProfileShareLocationRow.swift`)
 * — offerte dès Ami, la feuille choisit durée et précision (la ville par défaut), puis
 * « X voit votre position (…) jusqu'à HH:MM » et « Arrêter », gardés même sous Ami.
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

afterEach(() => unmountAll());

const ADA_ID = 'a'.repeat(24);
const ADA = { id: ADA_ID, username: 'ada', displayName: 'Ada', avatar: null };
const OWNER = 'c'.repeat(24);
const PARIS = { latitude: 48.8566, longitude: 2.3522 };
const noop = () => undefined;

function makeCenter({ online = true }: { readonly online?: boolean } = {}): { center: SharedLocationSharingCenter; starts: unknown[]; stops: () => number } {
  const starts: unknown[] = [];
  let stops = 0;
  const memory = new Map<string, string>();
  /* L'horloge AVANCE entre l'ajout et la publication, comme sur un appareil : le relevé de position s'attend.
     Lue sur la machine, elle rendait deux fois la même milliseconde hors charge et le témoin ne mesurait rien (#18539). */
  let clock = Date.now();
  const center = createSharedLocationSharingCenter({
    now: () => (clock += 5),
    emitter: {
      start: async (payload) => {
        starts.push(payload);
        return { kind: 'started', expiresAt: Date.now() + 3_600_000 };
      },
      update: async () => ({ kind: 'started', expiresAt: Date.now() + 3_600_000 }),
      stop: async () => {
        stops += 1;
        return online;
      },
    },
    fixes: { isGranted: async () => true, currentFix: async () => ({ kind: 'fix', fix: PARIS }), follow: () => () => undefined },
    storage: { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) },
    storageKey: 'roster',
    schedule: () => () => undefined,
    owner: OWNER,
    currentAccount: () => OWNER,
  });
  return { center, starts, stops: () => stops };
}

describe('la vue', () => {
  test('sans partage : « Partager ma position », nommé pour la personne', () => {
    const html = renderToStaticMarkup(<ProfileShareLocationRowView language="fr" name="Ada" entry={null} busy={false} onShare={noop} onStop={noop} />);
    expect(html).toContain('Partager ma position');
    expect(html).toContain('aria-label="Partager ma position avec Ada"');
  });

  test('pendant un partage : la précision, l’échéance et « Arrêter »', () => {
    const until = new Date(2026, 10, 14, 9, 30).getTime();
    const html = renderToStaticMarkup(<ProfileShareLocationRowView language="fr" name="Ada" entry={{ precision: 'neighborhood', until }} busy={false} onShare={noop} onStop={noop} />);
    expect(html).toContain('Ada voit votre position (au quartier près) jusqu’à 09:30');
    expect(html).toContain('data-share-location-stop');
  });
});

describe('la ligne branchée', () => {
  test('sous Ami et sans partage : rien', async () => {
    const { center } = makeCenter();
    const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered={false} onNotice={noop} center={center} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('sans compte connecté : rien', async () => {
    const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered onNotice={noop} center={null} />);
    await settle();
    expect(host.innerHTML).toBe('');
  });

  test('partager à la ville pendant 1 h, par défaut, puis arrêter d’un geste', async () => {
    const { center, starts, stops } = makeCenter();
    const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered onNotice={noop} center={center} />);
    await settle();
    await click(host.querySelector<HTMLButtonElement>('[data-share-location]'));
    await settle();
    await click(document.querySelector<HTMLButtonElement>('[data-share-location-confirm]'));
    await settle();
    expect(starts).toEqual([{ recipients: [{ userId: ADA_ID, precision: 'city' }], durationMinutes: 60, position: PARIS }]);
    expect(host.querySelector('[data-share-location-active]')?.textContent).toContain('à la ville près');
    await click(host.querySelector<HTMLButtonElement>('[data-share-location-stop]'));
    await settle();
    expect(stops()).toBe(1);
    expect(host.querySelector<HTMLButtonElement>('[data-share-location]')).not.toBeNull();
  });

  test('un partage parti entre dans les récents de la feuille de la carte ; un refus n’y entre pas (#22735)', async () => {
    const { center } = makeCenter();
    const noted: (readonly string[])[] = [];
    const recents = { read: () => [], note: (sharedWith: readonly string[]) => void noted.push(sharedWith) };
    const shareFrom = async (sharing: SharedLocationSharingCenter) => {
      const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered onNotice={noop} center={sharing} recents={recents} />);
      await settle();
      await click(host.querySelector<HTMLButtonElement>('[data-share-location]'));
      await settle();
      await click(document.querySelector<HTMLButtonElement>('[data-share-location-confirm]'));
      await settle();
    };
    await shareFrom({ ...center, share: async () => 'location-denied' as const });
    expect(noted).toEqual([]);
    unmountAll();
    await shareFrom(center);
    expect(noted).toEqual([[ADA_ID]]);
  });

  test('un partage en cours garde la ligne même descendu sous Ami', async () => {
    const { center } = makeCenter();
    await center.share({ userId: ADA_ID, precision: 'exact', durationMinutes: 480 });
    const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered={false} onNotice={noop} center={center} />);
    await settle();
    expect(host.querySelector<HTMLButtonElement>('[data-share-location-stop]')).not.toBeNull();
  });

  test('un refus se dit, sans rien adopter', async () => {
    const { center } = makeCenter();
    const notices: string[] = [];
    const refusing = { ...center, share: async () => 'location-denied' as const };
    const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered onNotice={(m) => notices.push(m)} center={refusing} />);
    await settle();
    await click(host.querySelector<HTMLButtonElement>('[data-share-location]'));
    await settle();
    await click(document.querySelector<HTMLButtonElement>('[data-share-location-confirm]'));
    await settle();
    expect(notices).toEqual(['Autorisez la localisation pour Meeshy dans votre navigateur pour partager votre position.']);
  });

  test('un « Arrêter » hors ligne se dit, la personne sort, et le partage s’arrêtera au retour du réseau (#18388)', async () => {
    const { center, stops } = makeCenter({ online: false });
    await center.share({ userId: ADA_ID, precision: 'city', durationMinutes: 60 });
    const notices: string[] = [];
    const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered onNotice={(m) => notices.push(m)} center={center} />);
    await settle();
    await click(host.querySelector<HTMLButtonElement>('[data-share-location-stop]'));
    await settle();
    expect(stops()).toBe(1);
    expect(notices).toEqual(['Le partage s’arrêtera dès le retour du réseau.']);
    expect(host.querySelector('[data-share-location-stop]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('[data-share-location]')).not.toBeNull();
  });

  const ASKED = { startedAt: 'S1', recipientIds: ['b'.repeat(24), 'd'.repeat(24), 'e'.repeat(24), 'f'.repeat(24)] };
  const KNOWN = [
    { userId: 'b'.repeat(24), name: 'Bob' },
    { userId: 'd'.repeat(24), name: 'Dan' },
    { userId: 'e'.repeat(24), name: 'Eve' },
    { userId: 'f'.repeat(24), name: 'Fay' },
  ];
  type Request = { readonly userId: string; readonly precision: 'city' | 'neighborhood' | 'exact'; readonly durationMinutes: 60 | 480; readonly replacing?: typeof ASKED };
  const pointedCenter = (asked: Request[]) => ({
    ...makeCenter().center,
    share: async (request: Request) => (asked.push(request), request.replacing === undefined ? { kind: 'replaces-chosen-point' as const, asked: ASKED } : null),
  });
  const askToReplace = async (asked: Request[], { notices = [] as string[], known = KNOWN } = {}) => {
    const host = await mount(<ProfileShareLocationRow language="fr" person={ADA} offered onNotice={(m) => notices.push(m)} center={pointedCenter(asked)} knownPeople={() => known} />);
    await settle();
    await click(host.querySelector<HTMLButtonElement>('[data-share-location]'));
    await settle();
    await click(document.querySelector<HTMLButtonElement>('[data-share-location-confirm]'));
    await settle();
    return document.querySelector('[data-share-location-replace-point]');
  };

  test('devant un point choisi ailleurs, « Partager » demande d’abord ; « Garder le point choisi » n’envoie rien (#20126)', async () => {
    const asked: Request[] = [];
    const notices: string[] = [];
    const dialog = await askToReplace(asked, { notices });
    expect(dialog?.textContent).toContain('Montrer votre position réelle ?');
    await click(document.querySelector<HTMLButtonElement>('[data-share-location-keep-point]'));
    await settle();
    expect(document.querySelector('[data-share-location-replace-point]')).toBeNull();
    expect(asked).toHaveLength(1);
    expect(notices).toEqual([]);
  });

  test('la question nomme trois personnes au plus, puis compte les autres (#20248)', async () => {
    const dialog = await askToReplace([]);
    expect(dialog?.textContent).toContain('Votre position réelle le remplacera chez Bob, Dan, Eve et 1 autre personne.');
  });

  test('ceux que cet appareil ne connaît pas se comptent, au pluriel', async () => {
    const dialog = await askToReplace([], { known: [{ userId: 'b'.repeat(24), name: 'Bob' }] });
    expect(dialog?.textContent).toContain('chez Bob et 3 autres personnes.');
  });

  test('« Montrer ma position réelle » rejoue le même choix avec la question posée (#20126, #20248)', async () => {
    const asked: Request[] = [];
    await askToReplace(asked);
    await click(document.querySelector<HTMLButtonElement>('[data-share-location-show-real]'));
    await settle();
    expect(asked.map((request) => request.replacing)).toEqual([undefined, ASKED]);
    expect(asked[1]).toMatchObject({ precision: 'city', durationMinutes: 60 });
    expect(document.querySelector('[data-share-location-replace-point]')).toBeNull();
  });
});
