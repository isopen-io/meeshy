/**
 * Un seul cache pour une seule préférence — témoins du cycle 47.
 *
 * La préférence de confidentialité gouverne SIX portes de diffusion (accusés de
 * lecture, accusés de livraison, indicateur de frappe, statut en ligne, « vu
 * à », drain de reconnexion). Jusqu'ici chaque famille de lecteurs mémoïsait
 * dans SON coin : cinq `Map` d'instance côté `PrivacyPreferencesService`
 * (gestionnaire Socket.IO, `PresenceVisibilityService`, et trois plugins de
 * routes), plus un cache statique côté `MessageReadStatusService`. Aucune
 * n'était invalidée à l'écriture.
 *
 * Ces témoins verrouillent les deux propriétés qui en découlent :
 *
 *  1. le cache est PARTAGÉ — une lecture chaude sert tous les lecteurs, quelle
 *     que soit l'instance ou le service qui la demande ;
 *  2. `invalidatePrivacyPreferences(userId)` est un point d'entrée UNIQUE — il
 *     atteint tous les lecteurs à la fois, sans qu'un appelant ait besoin de
 *     tenir la référence d'une instance.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeEach, afterEach, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

jest.mock('../../../../utils/logger-enhanced.js', () => ({
  enhancedLogger: {
    child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }),
  },
}));

import {
  clearPrivacyPreferencesCache,
  invalidatePrivacyPreferences,
  loadPrivacyPreferencesCached,
  privacyPreferencesCacheSize,
  privacyPreferencesInFlightSize,
  PRIVACY_PREFERENCES_IN_FLIGHT_MAX,
} from '../../../../services/preferences/privacy-cache';
import { PrivacyPreferencesService } from '../../../../services/PrivacyPreferencesService';
import { MessageReadStatusService } from '../../../../services/MessageReadStatusService';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

// ─── Doubles ─────────────────────────────────────────────────────────────────

const USER = 'usr-000000000000000000000001';

/**
 * Modélise les DEUX rangements, comme le double de `PrivacyPreferencesService` :
 * le document `UserPreferences.privacy` fait foi, les lignes `UserPreference`
 * héritées ne parlent que pour les utilisateurs sans document.
 */
function makePrisma(privacyByUser: Record<string, unknown> = {}) {
  const idsOf = (where: any): string[] =>
    Array.isArray(where?.userId?.in) ? where.userId.in : [where?.userId].filter(Boolean);

  const state = { privacyByUser };

  const prisma = {
    userPreferences: {
      findMany: jest.fn<any>().mockImplementation(async ({ where }: any) =>
        idsOf(where)
          .filter((id) => state.privacyByUser[id] !== undefined)
          .map((userId) => ({ userId, privacy: state.privacyByUser[userId] }))
      ),
    },
    userPreference: {
      findMany: jest.fn<any>().mockResolvedValue([]),
    },
  };

  return {
    prisma: prisma as unknown as PrismaClient,
    documentReads: () => (prisma.userPreferences.findMany as jest.Mock<any>).mock.calls.length,
    rewrite: (privacy: Record<string, unknown>) => {
      state.privacyByUser = { [USER]: privacy };
    },
  };
}

const participants = [{ id: 'part-1', userId: USER }];

// ─── Témoins ─────────────────────────────────────────────────────────────────

describe('cache partagé des préférences de confidentialité', () => {
  beforeEach(() => {
    clearPrivacyPreferencesCache();
  });

  afterEach(() => {
    clearPrivacyPreferencesCache();
    jest.clearAllMocks();
  });

  describe('une seule lecture sert tous les lecteurs', () => {
    it('deux instances de PrivacyPreferencesService partagent la même mémoire', async () => {
      const { prisma, documentReads } = makePrisma({ [USER]: { showReadReceipts: false } });

      const managerSide = new PrivacyPreferencesService(prisma);
      const routeSide = new PrivacyPreferencesService(prisma);

      await managerSide.getPreferences(USER);
      const fromRoute = await routeSide.getPreferences(USER);

      expect(fromRoute.showReadReceipts).toBe(false);
      expect(documentReads()).toBe(1);
    });

    it("la porte des accusés de lecture réutilise la lecture du service de préférences", async () => {
      const { prisma, documentReads } = makePrisma({ [USER]: { showReadReceipts: false } });

      await new PrivacyPreferencesService(prisma).getPreferences(USER);
      const visible = await new MessageReadStatusService(prisma).filterReadReceiptVisible(
        participants
      );

      expect(visible).toEqual([]);
      expect(documentReads()).toBe(1);
    });

    it('le résolveur mémoïse aussi les utilisateurs SANS réglage stocké', async () => {
      const { prisma, documentReads } = makePrisma({});

      await loadPrivacyPreferencesCached(prisma, [USER]);
      await loadPrivacyPreferencesCached(prisma, [USER]);

      expect(documentReads()).toBe(1);
    });

    it("ne redemande à la base que les utilisateurs encore inconnus", async () => {
      const { prisma, documentReads } = makePrisma({ [USER]: { showLastSeen: false } });

      await loadPrivacyPreferencesCached(prisma, [USER]);
      const resolved = await loadPrivacyPreferencesCached(prisma, [USER, 'usr-second']);

      expect(resolved.get(USER)?.showLastSeen).toBe(false);
      expect(documentReads()).toBe(2);
      expect(
        ((prisma as any).userPreferences.findMany as jest.Mock<any>).mock.calls[1][0].where.userId.in
      ).toEqual(['usr-second']);
    });
  });

  describe('invalidatePrivacyPreferences atteint TOUS les lecteurs', () => {
    it('un service de préférences déjà chaud relit la base', async () => {
      const { prisma, rewrite } = makePrisma({ [USER]: { showOnlineStatus: true } });
      const sut = new PrivacyPreferencesService(prisma);

      await sut.getPreferences(USER);
      rewrite({ showOnlineStatus: false });
      invalidatePrivacyPreferences(USER);

      expect((await sut.getPreferences(USER)).showOnlineStatus).toBe(false);
    });

    it('la porte des accusés de lecture, déjà chaude, relit la base', async () => {
      const { prisma, rewrite } = makePrisma({ [USER]: { showReadReceipts: true } });
      const sut = new MessageReadStatusService(prisma);

      expect(await sut.filterReadReceiptVisible(participants)).toHaveLength(1);

      rewrite({ showReadReceipts: false });
      invalidatePrivacyPreferences(USER);

      expect(await sut.filterReadReceiptVisible(participants)).toEqual([]);
    });

    it("une écriture d'un utilisateur ne jette pas la mémoire des autres", async () => {
      const other = 'usr-000000000000000000000002';
      const { prisma, documentReads } = makePrisma({
        [USER]: { showReadReceipts: false },
        [other]: { showReadReceipts: false },
      });
      const sut = new PrivacyPreferencesService(prisma);

      await sut.getPreferences(USER);
      await sut.getPreferences(other);
      const readsBefore = documentReads();

      invalidatePrivacyPreferences(USER);
      await sut.getPreferences(other);

      expect(documentReads()).toBe(readsBefore);
    });
  });

  describe("un échec de lecture n'est jamais mémoïsé", () => {
    it('la lecture suivante retente la base', async () => {
      const prisma = {
        userPreferences: {
          findMany: jest
            .fn<any>()
            .mockRejectedValueOnce(new Error('boom'))
            .mockResolvedValue([{ userId: USER, privacy: { showReadReceipts: false } }]),
        },
        userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
      } as unknown as PrismaClient;

      await expect(loadPrivacyPreferencesCached(prisma, [USER])).rejects.toThrow('boom');

      const resolved = await loadPrivacyPreferencesCached(prisma, [USER]);
      expect(resolved.get(USER)?.showReadReceipts).toBe(false);
    });
  });
});

/**
 * Déduplication EN VOL — #21008.
 *
 * Le module lisait le cache, et sur un miss lisait la base puis mettait en
 * cache. **Il n'y avait rien entre les deux** : K appels concurrents pour le
 * MÊME identifiant sur un cache froid déclenchaient K lectures, dont K−1 de
 * travail jeté. C'est le *cache stampede* classique, et il est invisible aux
 * témoins ci-dessus — chaque appel rend la bonne valeur.
 *
 * Il se payait sur le chemin le plus emprunté du produit : le drain de
 * reconnexion (#20978) lit la préférence une fois par conversation avec
 * arriéré, et ses K diffusions partent en parallèle. Le lot d'alors l'avait
 * ATTÉNUÉ par un ORDRE — une lecture faite avant l'éventail et son résultat
 * JETÉ, pour sérialiser les K suivantes derrière une seule — ce qui ne valait
 * que pour ce site.
 *
 * Les témoins ci-dessous verrouillent les trois propriétés de la carte de
 * promesses en vol, et la troisième est celle qu'on oublie :
 *
 *  1. K appels concurrents pour le même id ⇒ UNE lecture, K résultats
 *     identiques — et un appel qui demande un id DÉJÀ en vol plus un id neuf ne
 *     redemande que le neuf ;
 *  2. une promesse en vol ne survit PAS à son rejet — la retenir mémoriserait
 *     la panne et la servirait à tous les appelants suivants, l'inverse exact
 *     du fail-OPEN que ce module tient ;
 *  3. la carte en vol est BORNÉE : le `BoundedTtlCache` ne borne que le cache
 *     de VALEURS, et une carte non bornée fuirait sous charge — une entrée par
 *     identifiant en cours de lecture.
 */
describe('déduplication des lectures EN VOL', () => {
  const OTHER = 'usr-000000000000000000000003';

  // Ce bloc est un `describe` de PREMIER niveau : il n'hérite d'aucun des
  // crochets du bloc voisin. Sans ces deux-ci, le cache de VALEURS survivait
  // d'un témoin au suivant et servait `USER` déjà chaud — trois des cinq
  // témoins mesuraient alors un chemin sans miss, c'est-à-dire exactement
  // l'absence du mécanisme qu'ils prétendent garder.
  beforeEach(() => {
    clearPrivacyPreferencesCache();
  });

  afterEach(() => {
    clearPrivacyPreferencesCache();
    jest.clearAllMocks();
  });

  const idsOf = (where: any): string[] =>
    Array.isArray(where?.userId?.in) ? where.userId.in : [where?.userId].filter(Boolean);

  /**
   * Un double dont la lecture de document ne se résout QUE sur ordre : c'est la
   * seule façon d'observer la fenêtre pendant laquelle une lecture est en vol.
   * Un `mockResolvedValue` la refermerait avant le deuxième appelant.
   */
  function makeDeferredPrisma(privacyByUser: Record<string, unknown> = {}) {
    const gates: Array<(outcome?: Error) => void> = [];

    const prisma = {
      userPreferences: {
        findMany: jest.fn<any>().mockImplementation(
          ({ where }: any) =>
            new Promise((resolve, reject) => {
              gates.push((outcome) => {
                if (outcome) reject(outcome);
                else
                  resolve(
                    idsOf(where)
                      .filter((id) => privacyByUser[id] !== undefined)
                      .map((userId) => ({ userId, privacy: privacyByUser[userId] }))
                  );
              });
            })
        ),
      },
      userPreference: { findMany: jest.fn<any>().mockResolvedValue([]) },
    };

    return {
      prisma: prisma as unknown as PrismaClient,
      documentReads: () => (prisma.userPreferences.findMany as jest.Mock<any>).mock.calls.length,
      readIds: () =>
        (prisma.userPreferences.findMany as jest.Mock<any>).mock.calls.map(([args]: any[]) =>
          idsOf(args.where)
        ),
      releaseAll: (outcome?: Error) => {
        const pending = [...gates];
        gates.length = 0;
        pending.forEach((gate) => gate(outcome));
      },
      /** Règle la plus ANCIENNE lecture encore en attente, et elle seule. */
      releaseNext: (outcome?: Error) => {
        const gate = gates.shift();
        if (!gate) throw new Error('aucune lecture en attente');
        gate(outcome);
      },
    };
  }

  it('cinq appels CONCURRENTS pour le même id ne paient qu’une lecture', async () => {
    const { prisma, documentReads, releaseAll } = makeDeferredPrisma({
      [USER]: { showReadReceipts: false },
    });

    const calls = Array.from({ length: 5 }, () => loadPrivacyPreferencesCached(prisma, [USER]));
    releaseAll();
    const results = await Promise.all(calls);

    expect(documentReads()).toBe(1);
    for (const resolved of results) expect(resolved.get(USER)?.showReadReceipts).toBe(false);
  });

  it('un appel concurrent ne redemande que les ids qui ne sont pas DÉJÀ en vol', async () => {
    const { prisma, readIds, releaseAll } = makeDeferredPrisma({
      [USER]: { showLastSeen: false },
      [OTHER]: { showLastSeen: true },
    });

    const first = loadPrivacyPreferencesCached(prisma, [USER]);
    const second = loadPrivacyPreferencesCached(prisma, [USER, OTHER]);
    releaseAll();
    const [, resolvedSecond] = await Promise.all([first, second]);

    expect(readIds()).toEqual([[USER], [OTHER]]);
    expect(resolvedSecond.get(USER)?.showLastSeen).toBe(false);
    expect(resolvedSecond.get(OTHER)?.showLastSeen).toBe(true);
  });

  it('la promesse en vol disparaît à la RÉSOLUTION', async () => {
    const { prisma, releaseAll } = makeDeferredPrisma({ [USER]: {} });

    const call = loadPrivacyPreferencesCached(prisma, [USER]);
    expect(privacyPreferencesInFlightSize()).toBe(1);
    releaseAll();
    await call;

    expect(privacyPreferencesInFlightSize()).toBe(0);
  });

  it('une lecture qui LÈVE ne mémorise pas la panne : l’appel suivant relit la base', async () => {
    const { prisma, documentReads, releaseAll } = makeDeferredPrisma({
      [USER]: { showReadReceipts: false },
    });

    const failing = Array.from({ length: 3 }, () =>
      loadPrivacyPreferencesCached(prisma, [USER])
    );
    releaseAll(new Error('boom'));
    for (const call of failing) await expect(call).rejects.toThrow('boom');

    expect(privacyPreferencesInFlightSize()).toBe(0);

    const retry = loadPrivacyPreferencesCached(prisma, [USER]);
    releaseAll();
    expect((await retry).get(USER)?.showReadReceipts).toBe(false);
    expect(documentReads()).toBe(2);
  });

  /**
   * La RACE que la déduplication a rendue visible, et qu'elle ne crée pas.
   *
   * L'en-tête de ce module dit pourquoi il existe : « couper ses accusés de
   * lecture prenait effet jusqu'à cinq minutes plus tard, pendant lesquelles le
   * serveur diffusait exactement ce que l'utilisateur venait de demander de
   * taire ». `invalidatePrivacyPreferences` purge le cache de VALEURS — et une
   * lecture PARTIE AVANT l'écriture remet sa valeur périmée dans ce cache
   * APRÈS la purge, pour cinq minutes. La fenêtre est celle d'un aller-retour
   * en base, et ce qu'elle laisse derrière elle est un consentement révoqué que
   * le serveur continue d'ignorer.
   *
   * Le défaut est ANTÉRIEUR à la déduplication (mesuré sur `origin/dev` : même
   * séquence, même résultat) et il n'est pas aggravé par elle — la fenêtre ne
   * change pas de durée, et l'écriture périmée part une fois au lieu de K. Il
   * est fermé ici parce que c'est le lot qui a ouvert la carte en vol, donc le
   * seul endroit où « une lecture en cours » devient une chose nommée.
   */
  it('une invalidation PENDANT une lecture en vol n’est pas écrasée par son résultat', async () => {
    const { prisma, releaseAll } = makeDeferredPrisma({ [USER]: { showReadReceipts: true } });

    const inFlight = loadPrivacyPreferencesCached(prisma, [USER]);
    // L'utilisateur coupe ses accusés : la purge arrive pendant que la lecture
    // d'AVANT est encore en vol.
    invalidatePrivacyPreferences(USER);
    releaseAll();
    await inFlight;

    expect(privacyPreferencesCacheSize()).toBe(0);
  });

  /**
   * L'autre moitié de l'invalidation, et elle n'est PAS couverte par la
   * précédente : disqualifier la mémoïsation d'une lecture périmée ne dit rien
   * de ce qu'on sert à l'appelant SUIVANT. Tant que l'entrée en vol survit à la
   * purge, il la REJOINT — et reçoit la valeur d'avant l'écriture, sans aucune
   * lecture pour la contredire.
   *
   * Le discriminant est donc le COMPTE de requêtes, pas la valeur : les deux
   * appelants lisent la même base, c'est le fait qu'il y ait DEUX lectures qui
   * atteste que la seconde n'a pas hérité de la première.
   *
   * Ce témoin donne aussi ses dents à la comparaison d'IDENTITÉ du retrait :
   * quand la lecture d'avant se règle, l'entrée en vol est celle de la lecture
   * d'APRÈS, et un retrait inconditionnel l'emporterait.
   */
  it('une invalidation ABANDONNE la lecture en vol : l’appelant suivant repart de la base', async () => {
    const { prisma, documentReads, releaseAll } = makeDeferredPrisma({
      [USER]: { showReadReceipts: true },
    });

    const before = loadPrivacyPreferencesCached(prisma, [USER]);
    invalidatePrivacyPreferences(USER);
    const after = loadPrivacyPreferencesCached(prisma, [USER]);

    releaseAll();
    await Promise.all([before, after]);

    expect(documentReads()).toBe(2);
    expect(privacyPreferencesInFlightSize()).toBe(0);
  });

  /**
   * La comparaison d'IDENTITÉ du retrait, et il faut TROIS appelants pour la
   * voir — c'est pourquoi le témoin d'abandon ci-dessus la laissait passer.
   *
   * Une lecture ABANDONNÉE par une purge se règle quand même. Si son retrait
   * était inconditionnel, elle emporterait l'entrée de la lecture qui l'a
   * REMPLACÉE, et le troisième appelant paierait une requête de plus pour une
   * valeur déjà en vol. Rien de faux ne serait servi : c'est une dépense, et
   * c'est exactement la dépense que ce lot supprime.
   */
  it('une lecture abandonnée qui se règle n’emporte pas l’entrée de celle qui l’a remplacée', async () => {
    const { prisma, documentReads, releaseNext, releaseAll } = makeDeferredPrisma({
      [USER]: { showReadReceipts: true },
    });

    const abandoned = loadPrivacyPreferencesCached(prisma, [USER]);
    invalidatePrivacyPreferences(USER);
    const replacing = loadPrivacyPreferencesCached(prisma, [USER]);

    releaseNext();
    await abandoned;

    const joining = loadPrivacyPreferencesCached(prisma, [USER]);
    releaseAll();
    await Promise.all([replacing, joining]);

    expect(documentReads()).toBe(2);
  });

  it('la carte en vol est BORNÉE — elle ne fuit pas sous charge', async () => {
    const { prisma, releaseAll } = makeDeferredPrisma({});

    const flooding = Array.from({ length: PRIVACY_PREFERENCES_IN_FLIGHT_MAX + 10 }, (_unused, i) =>
      loadPrivacyPreferencesCached(prisma, [`usr-flood-${i}`])
    );

    expect(privacyPreferencesInFlightSize()).toBeLessThanOrEqual(
      PRIVACY_PREFERENCES_IN_FLIGHT_MAX
    );

    releaseAll();
    await Promise.all(flooding);
  });
});
