import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, loadEngagementProgress } from '@/lib/api/engagement';
import { httpTransport } from '@/lib/api/client';
import type { Attachment } from '@/lib/api/types';
import { appQueryClient } from '@/lib/api/query-client';
import { gamePrefs } from '@/lib/game/preferences';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { audioCarryStore, carryAudio, dropCarriedAudio } from '@/lib/view/audio-carry';
import { callStore } from '@/lib/calls/call-store';
import { BANNER_EXIT_MS, miniPlayerReadyStore, reportCallResumeShown, reportMiniPlayerReady } from '@/lib/view/top-band';
import { playerBannerVisitStore } from '@/lib/view/player-banner-visit';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { TopBand } from './top-band';

/**
 * LE BANDEAU NE SE VIDE JAMAIS (#9494) — quand un audio arrive, le chunk du
 * mini-lecteur se charge : la bannière du joueur RESTE à sa place (dans la
 * pile, pas en sortie) jusqu'à ce que le mini-lecteur soit prêt, puis elle
 * sort. Un fichier à part : le chunk ne se charge qu'une fois par processus, et
 * ce témoin doit être le premier à le demander.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, settle, unmountAll } = createActMounter();

/** La progression de démonstration, relue UNE fois et reposée avant chaque témoin. */
let progress: unknown = null;

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGameCatalog('fr');
  const cached = await loadEngagementProgress({ source: 'fixtures', transport: httpTransport });
  if (!cached.ok) throw new Error('progression de démonstration attendue');
  progress = cached.data;
  /**
   * LE CHUNK DE LA BANNIÈRE EST CHARGÉ ICI — ET LUI SEUL (#21472).
   *
   * `TopBand` monte `PlayerBannerHost` et `MiniAudioPlayerHost` par `lazy()`.
   * Sonder le DOM en boucle pour voir paraître la BANNIÈRE fait attendre une
   * transpilation, dont la durée appartient à l'hôte — 1,2 s ici, 11 s sur un
   * agent GitHub, où le budget de 10 s du 2026-12-03 (#21432) expirait. Le
   * module importé avant le montage entre dans le cache du processus : l'usine
   * de `lazy()` le retrouve résolu, et il ne reste qu'un tour de rendu.
   *
   * **`mini-audio-player` N'EST PAS préchargé, et c'est la leçon de ce lot.**
   * Sa lenteur n'est pas un obstacle à contourner : elle est le SUJET du
   * témoin — « la bannière reste dans la pile TANT QUE le mini-lecteur n'est
   * pas prêt ». Le précharger a fait passer la pastille de `shown` à
   * `leaving` au moment même où le témoin l'affirme, et donc rendu le témoin
   * rouge pour la raison inverse de celle qu'on corrigeait.
   *
   * > Avant de préchauffer ce qu'un témoin attend, demander lequel de ses
   * > attentes est une PRÉCONDITION et lequel est l'OBJET de la mesure.
   */
  const banner = await import('./player-banner');
  await banner.loadPlayerBannerCatalog();
});
/**
 * LES TROIS PRÉCONDITIONS DE LA BANNIÈRE SE POSENT AVANT CHAQUE TÉMOIN, PAS UNE
 * FOIS AVANT LES AWAITS (#21472, mesuré sur la CI du 2026-12-05).
 *
 * `top-band.tsx` ne rend la bannière que si
 * `signedIn && !prefs.hidden && reserves && visit !== 'gone'`. Les trois
 * dernières vivent dans des magasins de PROCESSUS que toute la suite partage :
 * `gamePrefs` (huit fichiers au moins y posent `hidden: true`), la progression
 * dans `appQueryClient`, et la visite du joueur.
 *
 * Elles étaient posées dans `beforeAll`, **avant quatre `await`** — et
 * `gamePrefs` ne l'était pas du tout, seulement REMIS dans `afterEach`, qui ne
 * tourne jamais avant l'unique témoin du fichier. Un fichier joué plus tôt
 * décidait donc de ce que celui-ci mesure, et le verdict dépendait de l'écart
 * de temps entre les deux : VERT ici, ROUGE sur l'agent GitHub, où la bannière
 * ne paraissait jamais — un `null` qui ne nomme aucune cause et que #21472 a
 * pris pour un budget d'horloge expiré.
 *
 * > **Un état de PROCESSUS remis dans `afterEach` n'est pas remis pour le
 * > premier témoin**, et un état posé avant un `await` peut être défait
 * > pendant. Les deux se réparent au même endroit : juste avant le montage.
 */
beforeEach(() => {
  /* `IS_REACT_ACT_ENVIRONMENT` est un drapeau de PROCESSUS que chaque fichier
     pose dans son `beforeAll` et RETIRE dans son `afterAll`. Posé une seule
     fois avant quatre `await`, il peut être retiré entre-temps par un
     `afterAll` asynchrone resté en vol chez le fichier précédent — et React
     refuse alors de rendre (« The current testing environment is not
     configured to support act(...) »), ce qui rend `[data-player-banner]` nul
     sans nommer la cause. Mesuré dans une fenêtre de 201 fichiers rejouée dans
     l'ordre de la CI. Le reposer ici est la même règle que les trois
     préconditions ci-dessous. */
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  /* L'APPEL PRIME SUR LE JOUEUR (`topBandSlots`) : une conversation d'appel ou
     un « Reprendre l'appel » laissés par un fichier précédent dans ces deux
     magasins de processus prennent la place de la bannière, et le témoin lit un
     `null` qui ne nomme rien. `top-band.test.tsx` les remet dans son
     `afterEach` ; aucun fichier ne garantit de le faire pour celui-ci. */
  callStore.setState({ call: null, waiting: null });
  reportCallResumeShown(false);
  dropCarriedAudio();
  gamePrefs.set({ hidden: false });
  appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, progress);
  playerBannerVisitStore.setState({ phase: 'armed', visit: 1 });
  /**
   * LA QUATRIÈME PRÉCONDITION EST CELLE QUE LE TÉMOIN MESURE, et c'est ce qui
   * la rendait invisible : `miniPlayerReadyStore` se pose à `true` la PREMIÈRE
   * fois que l'usine de `lazy()` du mini-lecteur résout, **et aucun fichier du
   * dépôt ne le remet à `false`** (mesuré : zéro occurrence dans les témoins).
   * Le préambule de ce fichier exigeait donc d'être « le premier à demander le
   * chunk » — une condition que la suite viole, `top-band.test.tsx` le chargeant
   * 76 fichiers plus tôt. Le remettre ici rend le témoin indépendant de l'ordre
   * au lieu de dépendre d'une exigence qu'il ne peut pas faire respecter.
   */
  miniPlayerReadyStore.setState({ ready: false });
});
afterEach(() => {
  unmountAll();
  dropCarriedAudio();
  gamePrefs.set({ hidden: false });
});
afterAll(async () => {
  appQueryClient.removeQueries({ queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY });
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const voice = { ...attachmentDefaults, id: 'a-voice', messageId: 'm-voice', mimeType: 'audio/wav', fileUrl: 'https://cdn.meeshy.me/original.wav', duration: 8_000 } as Attachment;

describe('un audio arrive pendant que le mini-lecteur se charge', () => {
  test('la bannière reste dans la pile (pas en sortie) tant que le mini-lecteur n’est pas prêt, puis elle sort', async () => {
    /* Les préconditions sont AFFIRMÉES, pas supposées : si l'une tombe, le
       témoin nomme laquelle au lieu de rendre un `[data-player-banner]` nul
       dont aucune cause ne se lit. C'est la différence entre le rouge de CI du
       2026-12-05 — « Received: null » — et un rouge qui s'instruit. */
    expect(gamePrefs.get().hidden).toBe(false);
    expect(callStore.getState().call).toBeNull();
    expect(callStore.getState().waiting).toBeNull();
    expect(playerBannerVisitStore.getState().phase).not.toBe('gone');
    expect(appQueryClient.getQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY)).not.toBeUndefined();

    const host = await mount(<TopBand routeKey="list" signedIn />);
    /* Les chunks sont déjà en cache (voir `beforeAll`) : ce qui reste à
       attendre est un TOUR DE RENDU, pas un chargement. Dix tours bornent une
       boucle qui en consomme un ou deux ; ils ne financent aucune latence. */
    for (let turn = 0; turn < 10 && host.querySelector('[data-player-banner]') === null; turn += 1) await settle();
    expect(host.querySelector('[data-player-banner]')).not.toBeNull();

    act(() => carryAudio({ attachment: voice, trackUrl: 'https://cdn.meeshy.me/fr.wav', trackLanguage: 'fr', positionMs: 0, rate: 1, title: 'Kwame' }));
    expect(audioCarryStore.getState().carried).not.toBeNull();
    expect(host.querySelector('[data-player-slot]')?.getAttribute('data-player-slot')).toBe('shown');

    /**
     * LE MINI-LECTEUR DEVIENT PRÊT PARCE QUE LE TÉMOIN LE DIT, pas parce qu'un
     * `import()` a fini (#21472).
     *
     * `reportMiniPlayerReady` n'est appelé que par l'usine de `lazy()`, qui ne
     * tourne QU'UNE FOIS par processus : dès qu'un autre fichier a monté le
     * mini-lecteur, cette bascule ne peut plus se produire ici, et le témoin
     * attendait un événement qui n'arriverait jamais. Le provoquer rend la
     * SECONDE moitié du témoin aussi indépendante de l'ordre que la première,
     * et ce qui est mesuré reste ce que ce fichier nomme : la réaction du
     * BANDEAU à la disponibilité du mini-lecteur, jamais la vitesse du
     * chargeur.
     */
    act(() => reportMiniPlayerReady());

    /* LA SORTIE, ELLE, DURE : `useBannerPresence` pose un `setTimeout` de
       `BANNER_EXIT_MS`. Le budget se DÉRIVE de cette constante — quatre fois
       la durée que le composant déclare — au lieu d'être un nombre de tours
       calibré sur une machine. Un budget attaché à une durée DÉCLARÉE tient
       sur n'importe quel hôte ; un budget attaché à la vitesse d'un
       transpileur, non (#21472). */
    const exitTurns = Math.ceil((BANNER_EXIT_MS * 4) / 20);
    for (let turn = 0; turn < exitTurns && host.querySelector('[data-player-slot]') !== null; turn += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    expect(host.querySelector('[data-top-bars]')?.getAttribute('data-top-band')).toBe('audio');
  });
});
