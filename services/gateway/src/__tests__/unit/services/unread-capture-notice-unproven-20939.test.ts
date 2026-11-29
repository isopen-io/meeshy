/**
 * #20939 — le compte de non-lus est composé de TROIS lectures, et la troisième
 * certifie un SOUS-compte.
 *
 * #20825 a donné une voix à l'ignorance du site qui COMPTE ; #20873 à celle du
 * MASQUAGE personnel. La troisième lecture — les AVIS DE CAPTURE, qui ne
 * comptent que chez l'auteur du message qu'ils nomment (#9630) — avale encore
 * sa panne, et **fail-CLOSED** : tous les candidats sont écartés pour tout le
 * monde, donc soustraits du compte, et le verdict rend `complete: true`.
 *
 * **La direction est l'INVERSE de celle de #20873, et c'est la pire.** Un
 * `unreadCount: 0` CERTIFIÉ vaut `bridgeComputed(undefined)` chez les cinq
 * émetteurs de `conversation:unread-updated`, donc `bridge: null`, donc
 * l'EFFACEMENT du pont par les deux clients — plus la pastille d'icône d'app
 * iOS décrémentée, écrite en cache disque, qui survit au redémarrage. C'est
 * l'incident exact que #20825 existe pour fermer.
 *
 * Portée, dite honnêtement : seules les fenêtres qui CONTIENNENT un candidat
 * paient la lecture (`candidateIds.length === 0` sort sans requête), donc
 * probabilité modérée et sévérité haute.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

import { measureUnreadCounts } from '../../../services/unreadCountsCore';
import { measureUnreadCount } from '../../../services/unreadCountOfParticipant';

const CONV = '507f1f77bcf86cd799439012';
const USER = '507f1f77bcf86cd799439077';
const PARTICIPANT = '507f1f77bcf86cd799439066';

const CAPTURE_READ_DOWN = new Error('replica set election');

/** Trois messages d'un TIERS, dont UN est candidat avis de capture (#9630). */
const WINDOW_ROWS = [
  { id: 'm-1', createdAt: new Date('2026-11-01T10:00:00.000Z'), senderId: 'p-other', messageSource: null, messageType: 'text', expiresAt: null },
  { id: 'm-2', createdAt: new Date('2026-11-01T11:00:00.000Z'), senderId: 'p-other', messageSource: null, messageType: 'text', expiresAt: null },
  {
    id: 'm-notice',
    createdAt: new Date('2026-11-01T12:00:00.000Z'),
    senderId: 'p-other',
    messageSource: 'system',
    messageType: 'system',
    expiresAt: new Date('2026-12-01T00:00:00.000Z'),
  },
];

/**
 * TROIS lectures passent par `prisma.message.findMany`, et il faut les séparer
 * toutes les trois — le premier jet de ce témoin ne séparait que deux, et il
 * tombait pour la MAUVAISE raison :
 *
 * | lecture | sa clause |
 * |---|---|
 * | la FENÊTRE de messages | ni `AND`, ni `id.in` |
 * | le RELEVÉ des candidats (axe 1 seulement) | `AND` + `conversationId` |
 * | la lecture des AVIS, DANS `uncountedCaptureNotices` | `AND` + `id.in` |
 *
 * Seule la TROISIÈME est avalée : un relevé de candidats qui lève PROPAGE déjà
 * jusqu'au `catch` de `measureUnreadCount`, qui dit honnêtement `complete:
 * false`. Faire tomber la deuxième ne mesure donc rien du défaut.
 */
const isCaptureNoticeRead = (args: any): boolean =>
  Array.isArray(args?.where?.AND) && Array.isArray(args?.where?.id?.in);

/** Le relevé des candidats de l'axe 1 : `AND`, mais porté par la conversation. */
const isCandidateSweep = (args: any): boolean =>
  Array.isArray(args?.where?.AND) && args?.where?.id?.in === undefined;

function prismaWhereOnlyTheCaptureReadFalls(options: { readonly candidates: boolean }) {
  const rows = options.candidates ? WINDOW_ROWS : WINDOW_ROWS.slice(0, 2);
  const findMany = jest.fn<any>(async (args: any) => {
    if (isCaptureNoticeRead(args)) throw CAPTURE_READ_DOWN;
    // Le relevé des candidats RÉPOND, et c'est ce qui rend le défaut
    // atteignable : il remet l'avis, puis la lecture qui le QUALIFIE tombe.
    if (isCandidateSweep(args)) return rows.filter((r) => r.messageSource === 'system');
    return rows;
  });
  return {
    findMany,
    prisma: {
      conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT, userId: USER, joinedAt: null }),
      },
      userConversationPreferences: {
        findFirst: jest.fn<any>().mockResolvedValue(null),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { findMany, count: jest.fn<any>().mockResolvedValue(3) },
    },
  };
}

describe('#20939 — une lecture d\'avis de capture qui ne conclut pas fait TAIRE le compteur', () => {
  beforeEach(() => jest.resetModules());

  it('measureUnreadCounts ne PROUVE aucun plancher quand la lecture des avis lève', async () => {
    const { prisma } = prismaWhereOnlyTheCaptureReadFalls({ candidates: true });

    const measured = await measureUnreadCounts(prisma as never, CONV, [
      { id: 'p-a', floorMs: null, hiddenMessageIds: null },
      { id: 'p-b', floorMs: null, hiddenMessageIds: null },
    ]);

    // La lecture est batchée sur les candidats de la fenêtre PARTAGÉE : tombée,
    // elle ne prouve rien d'aucun plancher.
    expect(measured.complete).toBe(false);
    expect([...measured.unproven].sort()).toEqual(['p-a', 'p-b']);
    // Et le compte est SERVI — le repli d'affichage que `unreadVerdict.ts`
    // promet aux lectures REST, qui jettent le verdict.
    expect(measured.counts.get('p-a')).toBeGreaterThan(0);
  });

  it('measureUnreadCount ne PROUVE pas son compte quand la lecture des avis lève', async () => {
    const { prisma } = prismaWhereOnlyTheCaptureReadFalls({ candidates: true });

    const measured = await measureUnreadCount(prisma as never, PARTICIPANT, CONV);

    expect(measured.complete).toBe(false);
    // `message.count` a répondu 3 : le compte voyage, le verdict dit qu'il
    // n'est pas prouvé.
    expect(measured.count).toBe(3);
  });

  it('PROUVE tout quand la fenêtre ne porte AUCUN candidat — aucune lecture d\'avis n\'est émise', async () => {
    const { prisma, findMany } = prismaWhereOnlyTheCaptureReadFalls({ candidates: false });

    const measured = await measureUnreadCounts(prisma as never, CONV, [
      { id: 'p-a', floorMs: null, hiddenMessageIds: null },
    ]);

    // `candidateIds.length === 0` sort sans requête : rien ne peut tomber, donc
    // le verdict est COMPLET. C'est le cas nominal, et il doit rester gratuit.
    expect(measured.complete).toBe(true);
    expect([...measured.unproven]).toEqual([]);
    expect(findMany.mock.calls.filter(([args]: any[]) => isCaptureNoticeRead(args))).toHaveLength(0);
  });

  it('PROUVE son compte quand les TROIS lectures concluent', async () => {
    const findMany = jest.fn<any>(async (args: any) =>
      isCaptureNoticeRead(args) || isCandidateSweep(args) ? [] : WINDOW_ROWS
    );
    const prisma = {
      conversationReadCursor: { findUnique: jest.fn<any>().mockResolvedValue(null) },
      participant: {
        findFirst: jest.fn<any>().mockResolvedValue({ id: PARTICIPANT, userId: USER, joinedAt: null }),
      },
      userConversationPreferences: {
        findFirst: jest.fn<any>().mockResolvedValue(null),
        findMany: jest.fn<any>().mockResolvedValue([]),
      },
      userMessageDeletion: { findMany: jest.fn<any>().mockResolvedValue([]) },
      message: { findMany, count: jest.fn<any>().mockResolvedValue(3) },
    };

    const measured = await measureUnreadCounts(prisma as never, CONV, [
      { id: 'p-a', floorMs: null, hiddenMessageIds: null },
    ]);

    expect(measured.complete).toBe(true);
    expect([...measured.unproven]).toEqual([]);
  });
});
