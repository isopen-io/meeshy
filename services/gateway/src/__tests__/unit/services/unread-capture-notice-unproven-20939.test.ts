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

import { withoutLifetime } from '../../helpers/lifetime-where';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

import { CAPTURE_NOTICE_KIND } from '@meeshy/shared/utils/capture-notice';

import { measureUnreadCounts } from '../../../services/unreadCountsCore';
import { measureUnreadCount } from '../../../services/unreadCountOfParticipant';

const CONV = '507f1f77bcf86cd799439012';
const USER = '507f1f77bcf86cd799439077';
const PARTICIPANT = '507f1f77bcf86cd799439066';

const CAPTURE_READ_DOWN = new Error('replica set election');

/**
 * L'avis tel que `loadCaptureNotices` le rend (forme de `NOTICE_SELECT`), et le
 * message qu'il NOMME tel que `loadCapturedMessages` le rend (`CAPTURED_SELECT`).
 *
 * `captureNoticeCountsFor` exige que le capturé soit de la main du lecteur et
 * l'avis d'une autre : c'est ce qui rend l'avis COMPTABLE pour `p-a` quand les
 * deux lectures concluent, donc ce qui rend le témoin de succès capable de
 * tomber.
 */
const NOTICE_ROW = {
  id: 'm-notice',
  conversationId: CONV,
  senderId: 'p-other',
  messageType: 'system',
  metadata: { kind: CAPTURE_NOTICE_KIND, capturedMessageId: 'm-captured' },
};
const CAPTURED_ROW = {
  id: 'm-captured',
  createdAt: new Date('2026-11-01T09:00:00.000Z'),
  deletedAt: null,
  senderId: 'p-a',
};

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
 * **QUATRE** lectures passent par `prisma.message.findMany`, et il faut les
 * séparer toutes les quatre. Ce témoin a compté FAUX deux fois avant d'y
 * arriver, et les deux erreurs méritent d'être écrites :
 *
 * | lecture | `AND` | `id.in` |
 * |---|---|---|
 * | la FENÊTRE de messages | ✗ | ✗ |
 * | le RELEVÉ des candidats (axe 1 seulement) | ✓ | ✗ |
 * | `loadCaptureNotices` — ce qui EST un avis | ✓ | ✓ |
 * | `loadCapturedMessages` — ce que l'avis NOMME, donc de QUI il compte | ✗ | ✓ |
 *
 * 1. Le premier jet ne séparait que `AND`, donc il faisait tomber le RELEVÉ —
 *    qui PROPAGE déjà jusqu'au `catch` de `measureUnreadCount`. Il tombait pour
 *    la mauvaise raison.
 * 2. Le second annonçait « TROIS lectures » et n'en séparait trois que par
 *    accident : `loadCapturedMessages` n'a PAS de clause `AND`, donc il
 *    retombait dans le repli de la FENÊTRE et recevait des lignes de MESSAGE
 *    déguisées en `CapturedMessage`. Le témoin « les lectures concluent » ne
 *    l'exerçait même pas (`ids.length === 0` ⇒ jamais appelée), et la mutation
 *    `loadCapturedMessages(...).catch(() => new Map())` restaurait le défaut
 *    ENTIER — même sous-compte, mais `proven: true` — sans faire tomber un seul
 *    témoin sur 844 suites. C'est la leçon 261 commise DANS le lot qui corrige
 *    la leçon 261, et le code de production le disait déjà :
 *    « seule une fenêtre qui CONTIENT un avis paie **les deux lectures** de
 *    classement » (`unreadCountsCore.ts`).
 *
 * Les DEUX dernières sont avalées par le même `try`, donc les deux ont leur
 * témoin.
 */
const isCaptureNoticeRead = (args: any): boolean =>
  Array.isArray(withoutLifetime(args?.where)?.AND) && Array.isArray(args?.where?.id?.in);

/** Le relevé des candidats de l'axe 1 : `AND`, mais porté par la conversation. */
const isCandidateSweep = (args: any): boolean =>
  Array.isArray(withoutLifetime(args?.where)?.AND) && args?.where?.id?.in === undefined;

/** Ce que l'avis NOMME : `id.in` SANS `AND`. La lecture qui décide de QUI il compte. */
const isCapturedRead = (args: any): boolean =>
  !Array.isArray(withoutLifetime(args?.where)?.AND) && Array.isArray(args?.where?.id?.in);

function prismaWhereOnlyTheCaptureReadFalls(options: {
  readonly candidates: boolean;
  /** Laquelle des DEUX lectures avalées tombe. Les deux restaurent le défaut. */
  readonly falls?: 'notices' | 'captured';
}) {
  const rows = options.candidates ? WINDOW_ROWS : WINDOW_ROWS.slice(0, 2);
  const falls = options.falls ?? 'notices';
  const findMany = jest.fn<any>(async (args: any) => {
    if (isCaptureNoticeRead(args)) {
      if (falls === 'notices') throw CAPTURE_READ_DOWN;
      // L'avis est LU, et il nomme un message : la lecture suivante est donc
      // émise, et c'est elle qui tombe.
      return [NOTICE_ROW];
    }
    if (isCapturedRead(args)) {
      if (falls === 'captured') throw CAPTURE_READ_DOWN;
      return [CAPTURED_ROW];
    }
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
    // La VALEUR, pas « > 0 » : le repli d'affichage doit être celui que
    // `unreadVerdict.ts` promet, et un `toBeGreaterThan(0)` ne verrait pas un
    // repli qui rétrécit sans atteindre zéro (audit F8).
    expect(measured.counts.get('p-a')).toBe(2);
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

  it('PROUVE son compte quand les QUATRE lectures concluent — et les exerce TOUTES', async () => {
    const seen: string[] = [];
    const findMany = jest.fn<any>(async (args: any) => {
      if (isCaptureNoticeRead(args)) { seen.push('notices'); return [NOTICE_ROW]; }
      if (isCapturedRead(args)) { seen.push('captured'); return [CAPTURED_ROW]; }
      if (isCandidateSweep(args)) { seen.push('sweep'); return []; }
      seen.push('window');
      return WINDOW_ROWS;
    });
    (globalThis as any).__seen = seen;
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
    // Sans cette assertion, le témoin passait au vert en n'exerçant que DEUX
    // des quatre lectures : `loadCapturedMessages` n'était jamais appelée, donc
    // la mutation qui l'avale ne faisait tomber personne (audit F3).
    expect(((globalThis as any).__seen as string[])).toContain('captured');
  });

  /**
   * LA SECONDE LECTURE AVALÉE PAR LE MÊME `try` — celle qui décide de QUI
   * l'avis compte. La mutation `loadCapturedMessages(...).catch(() => new Map())`
   * restaure le défaut ENTIER (carte vide ⇒ `captureNoticeCountsFor` rend
   * `false` pour tout le monde ⇒ tous les avis écartés) avec `proven: true`.
   * Elle ne faisait tomber AUCUN témoin sur 844 suites avant celui-ci.
   */
  it('ne PROUVE rien quand c\'est la lecture du message NOMMÉ qui lève', async () => {
    const { prisma } = prismaWhereOnlyTheCaptureReadFalls({ candidates: true, falls: 'captured' });

    const measured = await measureUnreadCounts(prisma as never, CONV, [
      { id: 'p-a', floorMs: null, hiddenMessageIds: null },
    ]);

    expect(measured.complete).toBe(false);
    expect([...measured.unproven]).toEqual(['p-a']);
  });

  it('ne PROUVE pas le compte d\'UN participant quand la lecture du message NOMMÉ lève', async () => {
    const { prisma } = prismaWhereOnlyTheCaptureReadFalls({ candidates: true, falls: 'captured' });

    const measured = await measureUnreadCount(prisma as never, PARTICIPANT, CONV);

    expect(measured.complete).toBe(false);
    expect(measured.count).toBe(3);
  });

  /**
   * LE GRAIN, et il est exact (audit F2). Un candidat SOUS le plancher d'un
   * participant ne peut pas changer SON compte : taire sa pastille serait la
   * retirer pour rien, et `emitUnreadCountsToRecipients` tait désormais PAR
   * DESTINATAIRE (#20873), donc le grain n'est pas cosmétique.
   */
  it('ne tait QUE les planchers qu\'un candidat pouvait changer', async () => {
    const { prisma } = prismaWhereOnlyTheCaptureReadFalls({ candidates: true });
    const noticeMs = new Date('2026-11-01T12:00:00.000Z').getTime();

    const measured = await measureUnreadCounts(prisma as never, CONV, [
      { id: 'p-below', floorMs: noticeMs - 1_000, hiddenMessageIds: null },
      { id: 'p-above', floorMs: noticeMs + 1_000, hiddenMessageIds: null },
    ]);

    expect([...measured.unproven]).toEqual(['p-below']);
    expect(measured.complete).toBe(false);
  });

  it('PROUVE tout quand le seul candidat est SOUS tous les planchers — l\'ensemble vide rend le verdict complet', async () => {
    const { prisma } = prismaWhereOnlyTheCaptureReadFalls({ candidates: true });
    const noticeMs = new Date('2026-11-01T12:00:00.000Z').getTime();

    const measured = await measureUnreadCounts(prisma as never, CONV, [
      { id: 'p-above', floorMs: noticeMs + 1_000, hiddenMessageIds: null },
    ]);

    // `unreadCountsPartlyProven` tient l'invariant : ensemble vide ⇒ COMPLET,
    // et c'est la vérité — aucun compte n'a pu changer.
    expect(measured.complete).toBe(true);
    expect([...measured.unproven]).toEqual([]);
  });
});
