/**
 * **#20814 N1 — LES HUIT `await` DE `emitPostToAudience`, QUE RIEN NE TENAIT.**
 *
 * #20779 a rendu `emitPostToAudience` `async` (elle LIT la room du post) et a
 * fait attendre ses huit sites d'appel. Mesuré par l'audit : retirer les huit
 * `await` laissait **275 suites / 4 338 témoins VERTS**. Les témoins
 * d'intégration ne distinguent pas l'attente d'une promesse DÉTACHÉE — il passe
 * assez de tours de micro-tâches entre `await handler.broadcastX()` et leurs
 * assertions pour que l'émission soit déjà partie.
 *
 * C'est la moitié du diff dont #20779 tire son intitulé, et un neuvième site
 * d'appel qui oublierait l'`await` produirait une **promesse détachée sans
 * `.catch`** — interdit explicite du dépôt (`CLAUDE.md` § Critical Gotchas,
 * leçons 230 et 307), et `emitServerEvent` ne rattrape rien. Sous le
 * `--unhandled-rejections=throw` de Node 22, un rejet sans écouteur termine le
 * PROCESS.
 *
 * ─── POURQUOI CE TÉMOIN EST ÉCRIT AINSI ──────────────────────────────────
 *
 * **Un `await` ne s'observe pas sur la valeur de retour** : une promesse
 * détachée résout `undefined` exactement comme une promesse attendue. Il
 * s'observe sur l'ORDRE — ce qui est vrai AU MOMENT où `broadcastPostUpdated`
 * rend la main. On suspend donc la lecture de la room du post sur un verrou
 * qu'on ne libère qu'après : si le site d'appel attend, la méthode n'a pas
 * encore rendu la main ; s'il détache, elle a rendu.
 *
 * C'est la forme que le dépôt prescrit pour cette famille (`CLAUDE.md` § Tests,
 * « un `.catch` sur promesse détachée se prouve par le RUNTIME, pas par le
 * retour de l'appelant »), appliquée à l'attente plutôt qu'au `.catch`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { SocialEventsHandler } from '../SocialEventsHandler';
import { resetSeparationCacheForTests } from '../../separatedRooms';
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

const AUTEUR = 'auteur-C-20814';
const AMI = 'ami-A-20814';
const COMPAGNON = 'compagnon-B-20814';
const POST_ID = '507f191e810c19729de20814';

function fauxPrisma() {
  const blocages: Record<string, readonly string[]> = { [AMI]: [COMPAGNON] };
  return {
    user: withBlockRawRead({
      findMany: jest.fn(async (args: any) => {
        if (args?.where?.blockedUserIds?.hasSome) {
          const sujets: string[] = args.where.blockedUserIds.hasSome;
          return Object.entries(blocages)
            .filter(([, cibles]) => cibles.some((c) => sujets.includes(c)))
            .map(([b, cibles]) => ({ id: b, blockedUserIds: [...cibles] }));
        }
        if (args?.where?.blockedUserIds?.has) {
          const cible: string = args.where.blockedUserIds.has;
          const candidats: string[] = args?.where?.id?.in ?? [];
          return candidats.filter((id) => (blocages[id] ?? []).includes(cible)).map((id) => ({ id }));
        }
        const ids: string[] = args?.where?.id?.in ?? [];
        return ids.map((id) => ({ id, blockedUserIds: [...(blocages[id] ?? [])] }));
      }),
      findUnique: jest.fn(async (args: any) => ({ blockedUserIds: [...(blocages[args?.where?.id] ?? [])] })),
    }),
    userRelation: { findMany: jest.fn(async () => []) },
    friendRequest: {
      findMany: jest.fn(async () => [
        { senderId: AUTEUR, receiverId: AMI, status: 'accepted', updatedAt: new Date('2026-11-28T00:00:00Z') },
      ]),
    },
  } as unknown as PrismaClient;
}

const post = () => ({
  id: POST_ID,
  authorId: AUTEUR,
  type: 'POST',
  content: 'le texte de C',
  visibility: 'PUBLIC',
  visibilityUserIds: [],
  communityId: null,
  mediaItems: [],
  comments: [{ id: 'c-de-B', author: { id: COMPAGNON, username: 'b' }, content: 'le commentaire de B' }],
} as any);

describe('#20814 N1 — le site d’appel ATTEND la lecture de la room du post', () => {
  it('`broadcastPostUpdated` ne rend pas la main avant que l’énumération ait répondu', async () => {
    let signalerEntree: (() => void) | null = null;
    /**
     * **L'ancrage se fait sur un SIGNAL, jamais sur un nombre de tours de
     * micro-tâches** — et c'est une correction mesurée. La première rédaction
     * en vidait vingt puis assertait : sous la mutation, `rendue` restait faux
     * parce que la chaîne de lectures AMONT (`getVisibilityFilteredRecipients`,
     * les deux séparations) n'avait pas fini de se dérouler, pas parce que le
     * site d'appel attendait. Le témoin passait donc dans les deux cas — une
     * décoration, exactement ce que le dépôt refuse d'appeler un témoin.
     *
     * Attendre l'ENTRÉE dans l'énumération prouve que tout l'amont est passé :
     * ce qui reste à décider est uniquement ce que fait le site d'appel.
     */
    const entreeDansLEnumeration = new Promise<void>((r) => {
      signalerEntree = r;
    });
    let libere: (() => void) | null = null;
    const enumerationSuspendue = new Promise<void>((r) => {
      libere = r;
    });
    let aRepondu = false;

    const cible: any = {
      to: () => cible,
      except: () => cible,
      emit: () => true,
    };
    const io = {
      to: () => cible,
      in: () => ({
        fetchSockets: async () => {
          signalerEntree?.();
          await enumerationSuspendue;
          aRepondu = true;
          return [];
        },
      }),
    } as any;

    const handler = new SocialEventsHandler({ io, prisma: fauxPrisma() });
    resetSeparationCacheForTests();

    let rendue = false;
    const diffusion = handler.broadcastPostUpdated(post(), AUTEUR);
    void diffusion.then(() => {
      rendue = true;
    });

    await entreeDansLEnumeration;
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    expect(aRepondu).toBe(false);
    /* **L'assertion qui tombe sans les `await`** : la diffusion détachée se
       serait déjà résolue, l'énumération restant en vol. */
    expect(rendue).toBe(false);

    libere?.();
    await diffusion;
    expect(aRepondu).toBe(true);
  });
});
