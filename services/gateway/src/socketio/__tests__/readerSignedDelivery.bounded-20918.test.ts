/**
 * #20918 — **la lecture qui compose les adresses SIGNÉES est bornée, et sa
 * troncature est un VERDICT.**
 *
 * `readerSignedTargets` lisait ses participants sans `take`. Toutes ses pairs
 * passent par `scanLiveParticipants` / `boundedRead`, qui bornent ET rendent un
 * verdict de troncature (`{ rows, complete }`) — l'idiome maison : une lecture
 * tronquée qui ne le dit pas transforme une IGNORANCE en AFFIRMATION.
 *
 * Trouvé parce que le double PARTAGÉ refuse de servir une telle lecture (« une
 * lecture de participants sans `take` est un `findMany` NU », #4165) : le témoin
 * de #20906 avait dû monter un double LOCAL pour ce seul site. C'est le genre de
 * contournement qui dit quelque chose du code, pas du harnais.
 *
 * ─── Pourquoi la troncature rend `PLAN_UNAVAILABLE` et non une liste courte ──
 *
 * Ce chemin est le SEUL canal vivant d'un `message:new` qui porte une pièce
 * protégée : il n'y a AUCUNE diffusion de room (`messageNewEmission.ts`). Une
 * liste tronquée omet donc des lecteurs légitimes du seul envoi qu'ils auraient
 * reçu, en silence.
 *
 * Or le verdict existe déjà, et il dit exactement cela : une lecture TOMBÉE rend
 * `PLAN_UNAVAILABLE` depuis #17026 — « je ne SAIS pas adresser » ⇒ rien en
 * direct, les chemins durables intacts. Une lecture TRONQUÉE est la même classe
 * d'ignorance : elle ne sait pas adresser TOUT LE MONDE. Elle rejoint donc le
 * même verdict, dont les deux enrobages best-effort portent déjà la sémantique
 * et nomment la panne chez l'appelant (`onError`).
 *
 * `null` serait le pire des trois : il veut dire « la diffusion de room suffit »,
 * donc il ferait partir l'adresse NUE d'une pièce protégée à toute la room.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { readerSignedTargets } from '../readerSignedDelivery';
import { PLAN_UNAVAILABLE } from '../planOutcome';
import { liveParticipantTable } from '../../__tests__/helpers/live-audience-double';
import { type MongoDocument } from '../../__tests__/helpers/mongo-where';

const CONV = '507f1f77bcf86cd799439011';
const NOW = new Date('2026-11-29T12:00:00.000Z');

const lecteur = (n: number): MongoDocument => ({
  id: `p-${n}`,
  userId: `u-${n}`,
  conversationId: CONV,
  isActive: true,
  shareLinkId: null,
  joinedAt: new Date('2026-11-01T00:00:00.000Z'),
  anonymousSession: null,
});

/**
 * Le double PARTAGÉ — celui qui REFUSE une lecture sans `take`. L'employer ici
 * est la moitié de la preuve : si la lecture redevenait nue, il JETTE.
 */
const prismaOf = (combien: number) => ({
  participant: liveParticipantTable(Array.from({ length: combien }, (_, i) => lecteur(i))),
  conversationShareLink: { findMany: jest.fn(async (_args: { where?: unknown }) => []) },
});

const piece = { id: 'a-1', fileUrl: '/u/a-1.jpg', mimeType: 'image/jpeg' };

const cibles = (prisma: unknown, cap?: number) =>
  readerSignedTargets(prisma as never, {
    conversationId: CONV,
    isViewOnce: true,
    attachments: [piece],
    now: NOW,
    ...(cap === undefined ? {} : { cap }),
  } as never);

describe('#20918 — la lecture du plan signé est BORNÉE', () => {
  it('passe par le double partagé, qui refuse un `findMany` NU — la borne est la condition de ce témoin', async () => {
    const prisma = prismaOf(3);

    const out = await cibles(prisma);

    expect(out).not.toBe(PLAN_UNAVAILABLE);
    expect(prisma.participant.lastArgs()?.take).toEqual(expect.any(Number));
  });

  it('sous la borne : les lecteurs sont tous adressés', async () => {
    const out = await cibles(prismaOf(3), 10);

    expect(Array.isArray(out)).toBe(true);
    expect((out as ReadonlyArray<{ participantId: string }>).map((t) => t.participantId)).toEqual([
      'p-0',
      'p-1',
      'p-2',
    ]);
  });

  /**
   * **LE témoin du lot.** Une liste COURTE serait servie en silence : trois
   * lecteurs adressés sur cinq, et les deux autres ne recevraient jamais ce
   * message — ce chemin n'a pas de diffusion de room pour les rattraper.
   */
  it('ATTEINTE : la troncature rend `PLAN_UNAVAILABLE`, jamais une liste courte', async () => {
    const out = await cibles(prismaOf(5), 3);

    expect(out).toBe(PLAN_UNAVAILABLE);
  });

  it('et ce n\'est PAS `null` — `null` ferait partir l\'adresse nue à toute la room', async () => {
    const out = await cibles(prismaOf(5), 3);

    expect(out).not.toBeNull();
  });

  it('sans pièce liée au lecteur, `null` — la diffusion de room suffit, et c\'est le seul cas qui le dit', async () => {
    const out = await readerSignedTargets(prismaOf(3) as never, {
      conversationId: CONV,
      attachments: [],
      now: NOW,
    } as never);

    expect(out).toBeNull();
  });
});
