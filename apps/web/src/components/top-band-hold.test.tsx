import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, loadEngagementProgress } from '@/lib/api/engagement';
import { httpTransport } from '@/lib/api/client';
import type { Attachment } from '@/lib/api/types';
import { appQueryClient } from '@/lib/api/query-client';
import { gamePrefs } from '@/lib/game/preferences';
import { loadGameCatalog } from '@/lib/i18n-game-catalog';
import { audioCarryStore, carryAudio, dropCarriedAudio } from '@/lib/view/audio-carry';
import { BANNER_EXIT_MS } from '@/lib/view/top-band';
import { playerBannerVisitStore } from '@/lib/view/player-banner-visit';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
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

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadGameCatalog('fr');
  const cached = await loadEngagementProgress({ source: 'fixtures', transport: httpTransport });
  if (!cached.ok) throw new Error('progression de démonstration attendue');
  appQueryClient.setQueryData(ENGAGEMENT_PROGRESS_QUERY_KEY, cached.data);
  // La visite est UNE par processus : un fichier joué plus tôt qui a monté le bandeau la laisse « partie »
  // trente secondes après, et la bannière ne reparaît alors jamais ici. Elle se réarme, comme dans `top-band.test.tsx`.
  playerBannerVisitStore.setState({ phase: 'armed', visit: 1 });
  /**
   * LES DEUX CHUNKS SONT CHARGÉS ICI, PAS ATTENDUS À L'HORLOGE (#21472).
   *
   * `TopBand` monte `PlayerBannerHost` et `MiniAudioPlayerHost` par `lazy()` :
   * leur usine fait un `import()` et charge un catalogue. Un témoin qui sonde
   * le DOM en boucle attend donc une TRANSPILATION, dont la durée appartient à
   * l'hôte — 1,2 s ici, 11 s sur un agent GitHub, où le budget de 10 s du
   * 2026-12-03 (#21432) expirait. Les MÊMES modules, importés avant le montage,
   * entrent dans le cache de modules du processus : l'usine de `lazy()` les
   * retrouve alors résolus, et il ne reste à attendre qu'un tour de rendu.
   * Le témoin ne mesure plus la vitesse de la machine.
   */
  const banner = await import('./player-banner');
  await banner.loadPlayerBannerCatalog();
  await import('./mini-audio-player');
  await loadInterfaceCatalog(currentInterfaceLanguage());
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
    const host = await mount(<TopBand routeKey="list" signedIn />);
    /* Les chunks sont déjà en cache (voir `beforeAll`) : ce qui reste à
       attendre est un TOUR DE RENDU, pas un chargement. Dix tours bornent une
       boucle qui en consomme un ou deux ; ils ne financent aucune latence. */
    for (let turn = 0; turn < 10 && host.querySelector('[data-player-banner]') === null; turn += 1) await settle();
    expect(host.querySelector('[data-player-banner]')).not.toBeNull();

    act(() => carryAudio({ attachment: voice, trackUrl: 'https://cdn.meeshy.me/fr.wav', trackLanguage: 'fr', positionMs: 0, rate: 1, title: 'Kwame' }));
    expect(audioCarryStore.getState().carried).not.toBeNull();
    expect(host.querySelector('[data-player-slot]')?.getAttribute('data-player-slot')).toBe('shown');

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
