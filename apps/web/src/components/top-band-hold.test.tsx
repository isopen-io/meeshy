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
const { mount, unmountAll } = createActMounter();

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
    /**
     * LE CHUNK SE CHARGE À FROID, ET CI N'EST PAS LE POSTE (#21432). 150
     * tours de 20 ms (3 s) suffisaient en local mais pas sous charge CI :
     * mesuré le 2026-12-03, le chunk n'était pas encore prêt à 3,2 s, le
     * témoin échouait par expiration de budget — et l'import `lazy()` resté
     * PENDANT au moment où le témoin abandonne continue de vivre (React le
     * met en cache pour tout le processus) : sa résolution tardive, plus
     * tard dans la suite, retombe hors de tout `act()` du témoin qui
     * l'attendait, et peut corrompre `ReactSharedInternals` au prochain
     * `act()` synchrone venu — la cascade de témoins sans rapport mesurée
     * dans le même job CI. Le budget est élargi, pas seulement pour CE
     * témoin : pour que l'import ait fini AVANT que quoi que ce soit ne
     * l'abandonne.
     */
    for (let attempt = 0; attempt < 500 && host.querySelector('[data-player-banner]') === null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(host.querySelector('[data-player-banner]')).not.toBeNull();

    act(() => carryAudio({ attachment: voice, trackUrl: 'https://cdn.meeshy.me/fr.wav', trackLanguage: 'fr', positionMs: 0, rate: 1, title: 'Kwame' }));
    expect(audioCarryStore.getState().carried).not.toBeNull();
    expect(host.querySelector('[data-player-slot]')?.getAttribute('data-player-slot')).toBe('shown');

    for (let attempt = 0; attempt < 40 && host.querySelector('[data-player-slot]') !== null; attempt += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(host.querySelector('[data-player-slot]')).toBeNull();
    expect(host.querySelector('[data-top-bars]')?.getAttribute('data-top-band')).toBe('audio');
  }, 20_000);
});
