import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { act } from 'react';

import { MY_PROFILE_QUERY_KEY, type MyProfile } from '@/lib/api/profile';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, loadEngagementProgress } from '@/lib/api/engagement';
import { httpTransport } from '@/lib/api/client';
import { appQueryClient } from '@/lib/api/query-client';
import { callStore } from '@/lib/calls/call-store';
import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import { carryAudio, dropCarriedAudio } from '@/lib/view/audio-carry';
import { closeConversationPreview, openConversationPreview } from '@/lib/notifications/conversation-preview';
import { gamePrefs } from '@/lib/game/preferences';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { PLAYER_BANNER_EXIT_MS, playerBannerVisitStore } from '@/lib/view/player-banner-visit';
import { isRecallingPlayerBanner, recallPlayerBanner } from '@/lib/view/player-banner-recall';
import { BannerRecallMount } from '@/lib/view/use-banner-recall';
import { BANNER_EXIT_MS, reportCallResumeShown } from '@/lib/view/top-band';
import { createActMounter } from '@/test-support/act-mount';
import { createManualClock } from '@/test-support/manual-clock';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { TopBand, type VisitTiming } from './top-band';

/**
 * LE BANDEAU DU HAUT (#9494) — l'appel prime, puis l'audio ; la bannière du
 * joueur n'a la place que quand rien ne joue, et jamais quand le jeu est
 * masqué. Elle se peint depuis le bloc `game` en cache, sans squelette.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGameCatalog('fr');
  const cached = await loadEngagementProgress({ source: 'fixtures', transport: httpTransport });
  if (!cached.ok) throw new Error('progression de démonstration attendue');
  appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, cached.data);
});
beforeEach(() => {
  dropCarriedAudio();
});
afterEach(() => {
  unmountAll();
  dropCarriedAudio();
  reportCallResumeShown(false);
  callStore.setState({ call: null, waiting: null });
  gamePrefs.set({ hidden: false });
  playerBannerVisitStore.setState({ phase: 'armed', visit: 1 });
});
afterAll(async () => {
  appQueryClient.removeQueries({ queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const band = (host: ParentNode): Element | null => host.querySelector('[data-top-bars]');
/** La sortie dure `BANNER_EXIT_MS` : on attend un peu plus, jamais moins. */
const leftTheBand = async (host: ParentNode): Promise<void> => {
  for (let attempt = 0; attempt < 30 && host.querySelector('[data-player-slot]') !== null; attempt += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
};
const waitForBanner = async (host: ParentNode): Promise<Element | null> => {
  for (let attempt = 0; attempt < 20 && host.querySelector('[data-player-banner]') === null; attempt += 1) await settle();
  return host.querySelector('[data-player-banner]');
};

describe('la priorité appel > audio > bannière', () => {
  test('rien ne joue : la bannière du joueur se peint depuis le cache, sans squelette', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(band(host)?.getAttribute('data-top-band')).toBe('player');
    expect(await waitForBanner(host)).not.toBeNull();
    expect(host.querySelector('[aria-busy="true"], [data-skeleton]')).toBeNull();
  });

  test('un appel arrive : la bannière s’efface ; il part : elle revient à la même place', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(await waitForBanner(host)).not.toBeNull();
    await act(async () => reportCallResumeShown(true));
    expect(band(host)?.getAttribute('data-top-band')).toBe('call');
    expect(host.querySelector('[data-player-banner]')).not.toBeNull();
    await leftTheBand(host);
    expect(host.querySelector('[data-player-banner]')).toBeNull();
    await act(async () => reportCallResumeShown(false));
    expect(band(host)?.getAttribute('data-top-band')).toBe('player');
    expect(await waitForBanner(host)).not.toBeNull();
  });

  test('un appel entrant prime aussi', async () => {
    callStore.setState({
      waiting: { callId: 'c1', conversationId: 'conv-1', media: 'audio', callerName: 'Amina', callerAvatar: null, isGroup: false, title: 'Amina' },
    });
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(band(host)?.getAttribute('data-top-band')).toBe('call');
    await leftTheBand(host);
    expect(host.querySelector('[data-player-banner]')).toBeNull();
  });
});

describe('la bannière sort en glissant, elle ne disparaît pas sèchement', () => {
  test('un appel arrive : elle est marquée « en sortie », hors de la pile, puis retirée', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(await waitForBanner(host)).not.toBeNull();
    expect(host.querySelector('[data-player-slot]')?.getAttribute('data-player-slot')).toBe('shown');
    await act(async () => reportCallResumeShown(true));
    expect(host.querySelector('[data-player-slot]')?.getAttribute('data-player-slot')).toBe('leaving');
    await leftTheBand(host);
    expect(host.querySelector('[data-player-slot]')).toBeNull();
  });

  test('en sortie, elle n’est plus atteignable : ni clic par-dessus l’appel, ni Tab, ni lecteur d’écran', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(await waitForBanner(host)).not.toBeNull();
    expect(host.querySelector('[data-player-slot]')?.hasAttribute('inert')).toBe(false);
    await act(async () => reportCallResumeShown(true));
    const slot = host.querySelector('[data-player-slot="leaving"]');
    expect(slot?.hasAttribute('inert')).toBe(true);
    expect(slot?.getAttribute('aria-hidden')).toBe('true');
    await leftTheBand(host);
    await act(async () => reportCallResumeShown(false));
    expect(host.querySelector('[data-player-slot]')?.hasAttribute('inert')).toBe(false);
    expect(host.querySelector('[data-player-slot]')?.hasAttribute('aria-hidden')).toBe(false);
  });

  test('elle revient quand l’appel part, à sa place, sans rester marquée en sortie', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(await waitForBanner(host)).not.toBeNull();
    await act(async () => reportCallResumeShown(true));
    await leftTheBand(host);
    await act(async () => reportCallResumeShown(false));
    expect(host.querySelector('[data-player-slot]')?.getAttribute('data-player-slot')).toBe('shown');
  });

  test('« Jeu masqué » : aucun remplaçant, aucune sortie — le bandeau est vide tout de suite', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(await waitForBanner(host)).not.toBeNull();
    await act(async () => gamePrefs.set({ hidden: true }));
    expect(host.querySelector('[data-player-slot]')).toBeNull();
  });
});

describe('quand la bannière n’a pas de place', () => {
  test('« Jeu masqué » : le bandeau reste vide', async () => {
    gamePrefs.set({ hidden: true });
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(band(host)?.getAttribute('data-top-band')).toBe('');
    expect(band(host)?.children.length).toBe(0);
  });

  test('sans session, aucune bannière', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn={false} />);
    expect(band(host)?.getAttribute('data-top-band')).toBe('');
  });

  test('la bannière arrive : sa place est réservée dans la même passe, jamais une tâche où elle recouvre l’en-tête', async () => {
    const measured = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect');
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement): DOMRect {
      const height = this.matches('[data-top-bars]') && this.querySelector('[data-player-banner]') !== null ? 58 : 0;
      return { x: 0, y: 8, width: 390, height, top: 8, left: 0, right: 390, bottom: 8 + height, toJSON: () => ({}) } as DOMRect;
    };
    try {
      const insets: number[] = [];
      const whileShown: number[] = [];
      const host = await mount(<TopBand routeKey="list" signedIn onInset={(pixels) => insets.push(pixels)} />);
      const column = band(host);
      if (column === null) throw new Error('bandeau attendu');
      const read = (): void => {
        if (column.querySelector('[data-player-banner]') !== null) whileShown.push(insets.at(-1) ?? 0);
      };
      read();
      const witness = new MutationObserver(read);
      witness.observe(column, { childList: true, subtree: true });
      expect(await waitForBanner(host)).not.toBeNull();
      await settle();
      witness.disconnect();
      expect(whileShown.length).toBeGreaterThan(0);
      expect(whileShown.every((pixels) => pixels === 70)).toBe(true);
    } finally {
      if (measured === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'getBoundingClientRect');
      else Object.defineProperty(HTMLElement.prototype, 'getBoundingClientRect', measured);
    }
  });

  test('la mesure bouchonnée de la passe précédente ne survit pas au témoin : le prototype partagé par tout le process retrouve sa mesure d’origine', () => {
    expect(Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'getBoundingClientRect')).toBeUndefined();
    expect(document.createElement('div').getBoundingClientRect().width).toBe(0);
  });

  test('hors des hubs (le fil), aucune bannière ni réserve', async () => {
    const insets: number[] = [];
    const host = await mount(<TopBand routeKey="thread" signedIn onInset={(pixels) => insets.push(pixels)} />);
    expect(band(host)?.getAttribute('data-top-band')).toBe('');
    expect(insets.every((pixels) => pixels === 0)).toBe(true);
  });
});

/**
 * LA VISITE (#9536) — la bannière n'apparaît qu'à l'ouverture de
 * l'application : 30 s après sa première peinture elle remonte, puis reste
 * retirée jusqu'à la prochaine ouverture. Les durées sont celles du porteur ;
 * les témoins les réduisent à quelques millisecondes.
 */
const TIMING = { holdMs: 40, exitMs: 40 } as const;

/**
 * L'HORLOGE DE LA VISITE ET DU RAPPEL (#25826) — leurs durées ne passent que quand le témoin le dit, une milliseconde
 * à la fois sous `act` : chaque échéance armée par un effet (la présence arme la sortie, la sortie le retrait) l'est
 * avant la milliseconde suivante, comme dans le navigateur, et jamais la charge du poste ne décide de ce qu'on lit.
 */
const ticking = () => {
  const clock = createManualClock();
  return {
    schedule: clock.schedule,
    timing: (durations: VisitTiming): VisitTiming => ({ ...durations, schedule: clock.schedule }),
    elapse: async (ms: number): Promise<void> => {
      for (let elapsed = 0; elapsed < ms; elapsed += 1) {
        await act(async () => clock.advance(1));
      }
    },
  };
};

/**
 * LE RAPPEL (#17366, retouche 3) — retirée, la bannière revient QUELQUES SECONDES quand un acte est réalisé, quand
 * l'Offrande est prête ou la Flamme à risque, ou quand on tire la liste ; puis elle repart seule.
 */
describe('la bannière rappelée', () => {
  const RECALL = { holdMs: 40, exitMs: 40 } as const;
  type Cached = { game: { missions: { unlocked: boolean; items: { completedAt: string | null }[] } } };

  test('tirer la liste la rappelle : elle revient le temps du rappel, puis repart', async () => {
    const clock = ticking();
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing(RECALL)} />);
    expect(await waitForBanner(host)).not.toBeNull();
    await clock.elapse(160);
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    await act(async () => recallPlayerBanner({ ms: 60, schedule: clock.schedule }));
    expect(await waitForBanner(host)).not.toBeNull();
    expect(isRecallingPlayerBanner()).toBe(true);
    await clock.elapse(200);
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    expect(playerBannerVisitStore.getState().phase).toBe('gone');
  });

  test('un acte réalisé, arrivé dans le cache, la rappelle sans aucune requête', async () => {
    const clock = ticking();
    const before = appQueryClient.getQueryData<Cached>(ENGAGEMENT_PROGRESS_QUERY_KEY);
    if (before === undefined) throw new Error('progression de démonstration attendue');
    const day = (done: number): Cached => ({
      ...before,
      game: { ...before.game, missions: { unlocked: true, items: [0, 1, 2].map((index) => ({ completedAt: index < done ? '2026-11-14T09:00:00.000Z' : null })) } },
    });
    try {
      appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, day(1));
      const host = await mount(
        <>
          <TopBand routeKey="list" signedIn timing={clock.timing(RECALL)} />
          <BannerRecallMount signedIn schedule={clock.schedule} />
        </>,
      );
      expect(await waitForBanner(host)).not.toBeNull();
      await clock.elapse(160);
      expect(host.querySelector('[data-player-slot]')).toBeNull();
      await act(async () => appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, day(2)));
      expect(await waitForBanner(host)).not.toBeNull();
      expect(isRecallingPlayerBanner()).toBe(true);
    } finally {
      appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, before);
    }
  });

  test('« Jeu masqué » : ni le geste ni un acte ne la rappellent', async () => {
    const clock = ticking();
    gamePrefs.set({ hidden: true });
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing(RECALL)} />);
    await act(async () => recallPlayerBanner({ ms: 60, schedule: clock.schedule }));
    await settle();
    expect(host.querySelector('[data-player-banner]')).toBeNull();
  });
});

describe('la bannière n’est là qu’à l’ouverture de l’application', () => {
  test('peinte, elle reste pendant la présence puis sort en remontant (inerte), puis le bandeau se vide', async () => {
    const clock = ticking();
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing({ holdMs: 60, exitMs: 80 })} />);
    expect(await waitForBanner(host)).not.toBeNull();
    expect(host.querySelector('[data-player-slot]')?.getAttribute('data-player-slot')).toBe('shown');
    await clock.elapse(90);
    const slot = host.querySelector('[data-player-slot]');
    expect(slot?.getAttribute('data-player-slot')).toBe('expiring');
    expect(slot?.hasAttribute('inert')).toBe(true);
    expect(slot?.className).toContain('player-banner-slot-expiring');
    await clock.elapse(120);
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    expect(playerBannerVisitStore.getState().phase).toBe('gone');
  });

  test('retirée, elle ne revient ni au changement de route ni à un nouveau rendu', async () => {
    const clock = ticking();
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing(TIMING)} />);
    expect(await waitForBanner(host)).not.toBeNull();
    await clock.elapse(160);
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    const again = await mount(<TopBand routeKey="calls" signedIn timing={clock.timing(TIMING)} />);
    await settle();
    expect(again.querySelector('[data-player-banner]')).toBeNull();
  });

  test('une nouvelle ouverture de l’application (retour après une vraie absence) la rappelle', async () => {
    const clock = ticking();
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing(TIMING)} />);
    expect(await waitForBanner(host)).not.toBeNull();
    await clock.elapse(160);
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    await act(async () => playerBannerVisitStore.getState().send('reopened'));
    expect(await waitForBanner(host)).not.toBeNull();
  });

  test('un appel tient la place moins longtemps que la fenêtre d’ouverture : la bannière paraît à son départ, ses 30 s entières', async () => {
    const clock = ticking();
    callStore.setState({
      waiting: { callId: 'c1', conversationId: 'conv-1', media: 'audio', callerName: 'Amina', callerAvatar: null, isGroup: false, title: 'Amina' },
    });
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing({ holdMs: 2_000, exitMs: 40 })} />);
    await clock.elapse(60);
    expect(playerBannerVisitStore.getState().phase).toBe('armed');
    await act(async () => callStore.setState({ waiting: null }));
    expect(await waitForBanner(host)).not.toBeNull();
    expect(playerBannerVisitStore.getState().phase).toBe('shown');
  });

  test('jamais peinte pendant la fenêtre d’ouverture (un appel qui dure) : la visite se ferme, la bannière ne surgit pas en pleine session', async () => {
    const clock = ticking();
    callStore.setState({
      waiting: { callId: 'c1', conversationId: 'conv-1', media: 'audio', callerName: 'Amina', callerAvatar: null, isGroup: false, title: 'Amina' },
    });
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing(TIMING)} />);
    await clock.elapse(160);
    expect(playerBannerVisitStore.getState().phase).toBe('gone');
    await act(async () => callStore.setState({ waiting: null }));
    await clock.elapse(60);
    expect(host.querySelector('[data-player-banner]')).toBeNull();
  });

  test('ouverte sur un écran sans bandeau (le fil) : revenir à la liste après la fenêtre ne la fait pas surgir', async () => {
    const clock = ticking();
    await mount(<TopBand routeKey="thread" signedIn timing={clock.timing(TIMING)} />);
    await clock.elapse(160);
    expect(playerBannerVisitStore.getState().phase).toBe('gone');
    const list = await mount(<TopBand routeKey="list" signedIn timing={clock.timing(TIMING)} />);
    await clock.elapse(60);
    expect(list.querySelector('[data-player-banner]')).toBeNull();
  });

  test('sans session, la fenêtre d’ouverture n’est pas entamée : la connexion ouvre la visite', async () => {
    const clock = ticking();
    await mount(<TopBand routeKey="list" signedIn={false} timing={clock.timing(TIMING)} />);
    await clock.elapse(160);
    expect(playerBannerVisitStore.getState().phase).toBe('armed');
  });

  test('une réouverture pendant qu’elle est encore là (minuteries gelées à l’arrière-plan) relance ses 30 s, puis elle sort — jamais une bannière qui reste', async () => {
    const clock = ticking();
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing({ holdMs: 80, exitMs: 40 })} />);
    expect(await waitForBanner(host)).not.toBeNull();
    await act(async () => playerBannerVisitStore.getState().send('reopened'));
    await clock.elapse(20);
    expect(playerBannerVisitStore.getState().phase).toBe('shown');
    await clock.elapse(260);
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    expect(playerBannerVisitStore.getState().phase).toBe('gone');
  });

  test('sans donnée du jeu : aucune bannière, et la visite reste armée', async () => {
    const clock = ticking();
    const cached = appQueryClient.getQueryData<{ game?: unknown }>(ENGAGEMENT_PROGRESS_QUERY_KEY);
    await act(async () => appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, { ...cached, game: undefined }));
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing({ holdMs: 2_000, exitMs: 40 })} />);
    await settle();
    expect(host.querySelector('[data-player-banner]')).toBeNull();
    expect(playerBannerVisitStore.getState().phase).toBe('armed');
    unmountAll();
    appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, cached);
  });

  test('la bannière de profil de l’utilisateur est le fond translucide de la bannière du joueur', async () => {
    const clock = ticking();
    const profile: MyProfile = {
      id: 'u1',
      username: 'amina',
      displayName: null,
      firstName: null,
      lastName: null,
      bio: '',
      avatar: null,
      banner: 'https://cdn.example/banners/amina.jpg',
      systemLanguage: 'fr',
      regionalLanguage: null,
      customDestinationLanguage: null,
      email: null,
      phone: null,
      createdAt: null,
    };
    appQueryClient.setQueryData(MY_PROFILE_QUERY_KEY, profile);
    const host = await mount(<TopBand routeKey="list" signedIn timing={clock.timing(TIMING)} />);
    expect(await waitForBanner(host)).not.toBeNull();
    expect(host.querySelector('[data-player-banner-backdrop]')?.getAttribute('src')).toBe('https://cdn.example/banners/amina.jpg');
    unmountAll();
    appQueryClient.removeQueries({ queryKey: MY_PROFILE_QUERY_KEY });
  });

  test('les sorties de la bannière durent ce que leurs minuteurs attendent (#18325)', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    const style = host.querySelector<HTMLElement>('[data-top-band]')!.style;
    expect(style.getPropertyValue('--player-banner-expire-ms')).toBe(`${PLAYER_BANNER_EXIT_MS}ms`);
    expect(style.getPropertyValue('--player-banner-leave-ms')).toBe(`${BANNER_EXIT_MS}ms`);
    expect(style.getPropertyValue('--player-banner-expire-curve')).toContain('cubic-bezier');
    unmountAll();
    const css = readFileSync(new URL('../styles/player-banner.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).not.toMatch(/\d+ms\b|cubic-bezier\(/);
  });

  test('la sortie dure ce que dit le porteur : une seconde, courbe douce, remontée hors de l’écran', () => {
    const css = readFileSync(new URL('../styles/player-banner.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\.player-banner-slot-expiring \{[^}]*animation: player-banner-expire var\(--player-banner-expire-ms\) var\(--player-banner-expire-curve\)/);
    expect(css).toMatch(/@keyframes player-banner-expire[\s\S]*translateY\(calc\(-100%/);
    expect(css).toMatch(/prefers-reduced-motion[\s\S]*\.player-banner-slot-expiring \{\s*animation: player-banner-fade/);
  });
});

describe('le mini-lecteur entre et sort du bandeau, il ne surgit pas (#21529)', () => {
  const voice = { ...attachmentDefaults, id: 'a-band', messageId: 'm-band', fileName: 'n.wav', originalName: 'n.wav', mimeType: 'audio/wav', fileUrl: '', uploadedBy: 'u', createdAt: '2026-12-04T09:00:00.000Z', duration: 8_000 } as Attachment;
  const slot = (host: ParentNode): Element | null => host.querySelector('[data-audio-slot]');
  const carry = (): void => carryAudio({ attachment: voice, trackUrl: '', trackLanguage: 'fr', positionMs: 0, rate: 1, title: 'Kwame', conversationId: null, messageId: null });
  const waitFor = async (check: () => boolean): Promise<void> => {
    for (let attempt = 0; attempt < 40 && !check(); attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
  };

  test('une piste confiée : le créneau est « montré » et porte le lecteur', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    expect(slot(host)).toBeNull();
    await act(async () => carry());
    await waitFor(() => host.querySelector('[data-mini-audio-player]') !== null);
    expect(slot(host)?.getAttribute('data-audio-slot')).toBe('shown');
    expect(slot(host)?.className).toContain('top-band-audio-shown');
    expect(slot(host)?.hasAttribute('inert')).toBe(false);
  });

  test('la piste rendue : le créneau sort, inerte et tu, garde la silhouette du lecteur, puis se vide', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    await act(async () => carry());
    await waitFor(() => host.querySelector('[data-mini-audio-player]') !== null);
    await act(async () => dropCarriedAudio());
    expect(slot(host)?.getAttribute('data-audio-slot')).toBe('leaving');
    expect(slot(host)?.hasAttribute('inert')).toBe(true);
    expect(slot(host)?.getAttribute('aria-hidden')).toBe('true');
    expect(slot(host)?.querySelector('[data-mini-audio-leaving]')?.textContent).toContain('Kwame');
    expect(slot(host)?.querySelector('audio, button')).toBeNull();
    await waitFor(() => slot(host) === null);
    expect(slot(host)).toBeNull();
  });

  test('en sortant, le lecteur garde sa disposition figée : anneau, pourcentage, titre, temps et place de la croix', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    await act(async () => carry());
    await waitFor(() => host.querySelector('[data-mini-audio-player]') !== null);
    await act(async () => dropCarriedAudio());
    const leaving = slot(host)?.querySelector('[data-mini-audio-leaving]');
    expect(leaving?.querySelector('[data-kit-play-ring][data-size="compact"]')).not.toBeNull();
    expect(leaving?.querySelector('[data-kit-play-ring-percent]')?.tagName).toBe('SPAN');
    expect(leaving?.querySelector('[data-mini-audio-title]')?.textContent).toBe('Kwame');
    expect(leaving?.querySelector('[data-mini-audio-time]')?.textContent).toBe('0:00');
    expect(leaving?.querySelector('[data-mini-audio-leaving-close]')).not.toBeNull();
    expect(leaving?.querySelector('button, audio, [role="progressbar"]')).toBeNull();
  });

  test('dans la conversation du vocal, le lecteur était effacé : la piste rendue ne fait surgir aucune silhouette', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    openConversationPreview('c-band');
    await act(async () => carryAudio({ attachment: voice, trackUrl: '', trackLanguage: 'fr', positionMs: 0, rate: 1, title: 'Kwame', conversationId: 'c-band', messageId: 'm-band' }));
    await waitFor(() => host.querySelector('[data-mini-audio-concealed]') !== null);
    await act(async () => dropCarriedAudio());
    const silhouette = host.querySelector('[data-mini-audio-leaving]');
    closeConversationPreview();
    expect(silhouette).toBeNull();
  });

  test('le créneau se vide à la fin de son animation de sortie, sans durée écrite à la main', async () => {
    const host = await mount(<TopBand routeKey="list" signedIn />);
    await act(async () => carry());
    await waitFor(() => host.querySelector('[data-mini-audio-player]') !== null);
    await act(async () => dropCarriedAudio());
    expect(slot(host)?.getAttribute('data-audio-slot')).toBe('leaving');
    await act(async () => {
      slot(host)?.dispatchEvent(new Event('animationend', { bubbles: true }));
    });
    expect(slot(host)).toBeNull();
    const css = readFileSync(new URL('../styles/top-band-audio.css', import.meta.url), 'utf8');
    expect(css).toMatch(/top-band-audio-out var\(--motion-rise-duration\) var\(--motion-rise\)/);
    expect(readFileSync(new URL('./top-band.tsx', import.meta.url), 'utf8')).not.toContain('AUDIO_EXIT_MS');
  });

  test('l’entrée et la sortie n’animent que transform et opacity, sur la courbe du kit, et se taisent sous « réduire les animations »', () => {
    const css = readFileSync(new URL('../styles/top-band-audio.css', import.meta.url), 'utf8');
    expect(css).toContain('var(--motion-rise)');
    expect(css).toContain('prefers-reduced-motion');
    expect(css).not.toMatch(/(height|width|top|margin)\s*:[^;]*;\s*\n\s*}\s*\n\s*to/);
  });
});
