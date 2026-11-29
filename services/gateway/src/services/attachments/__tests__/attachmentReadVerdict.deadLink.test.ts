/**
 * #20896, côté CONSOMMATEUR — la porte d'admission sert les OCTETS d'un
 * fichier, et c'est là que le défaut se mesure.
 *
 * `resolveAttachmentReadVerdict` annonce « actif, jamais banni, lien d'entrée
 * qui admet encore » ; sa lecture ne projetait pas `userId`, et la loi du lien
 * ne lisait que l'échéance. Un invité SANS COMPTE dont l'hôte venait de FERMER
 * le lien retéléchargeait donc les fichiers de la conversation — pendant que le
 * REST lui répondait « accès retiré » sur tout le reste.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { FastifyRequest } from 'fastify';

import { resolveAttachmentReadVerdict } from '../attachmentReadVerdict';

const MESSAGE_ID = '507f1f77bcf86cd799439011';
const CONVERSATION_ID = '507f1f77bcf86cd799439012';
const GUEST_PARTICIPANT = '507f1f77bcf86cd799439017';
const MEMBER_PARTICIPANT = '507f1f77bcf86cd799439018';
const MEMBER_USER = '507f1f77bcf86cd799439019';
const LINK_ID = '507f1f77bcf86cd799439020';

/**
 * `resolveAttachmentReadVerdict` lit l'horloge AMBIANTE (`new Date()`) — c'est
 * sa jumelle signée qui reçoit `now`. Les dates de ce témoin sont donc ancrées
 * sur le présent RÉEL : une échéance posée dans un futur absolu passerait pour
 * vivante, et l'échéance est précisément le régime de non-régression du lot.
 */
const NOW = new Date();
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

type LinkRow = { expiresAt?: Date | null; isActive?: boolean | null; guestRevocationPendingAt?: Date | null };

function setup(input: { reader: 'guest' | 'member'; link: LinkRow | null }) {
  const isGuest = input.reader === 'guest';
  const participant = {
    id: isGuest ? GUEST_PARTICIPANT : MEMBER_PARTICIPANT,
    userId: isGuest ? null : MEMBER_USER,
    role: 'member',
    joinedAt: ago(3_600_000),
    shareLinkId: LINK_ID,
    historyVisibleFrom: null,
    // Le plancher d'historique est TRANCHÉ par ce droit figé : ce témoin juge la
    // PORTE, pas la FENÊTRE (#17140), et les deux se décident séparément.
    permissions: { canViewHistory: true },
    anonymousSession: null,
    user: null,
  };
  const prisma = {
    message: {
      findUnique: jest.fn<any>().mockResolvedValue({
        conversationId: CONVERSATION_ID,
        deletedAt: null,
        expiresAt: null,
        viewOnceBurnAt: null,
        senderId: '507f1f77bcf86cd799439015',
        createdAt: ago(600_000),
        isViewOnce: false,
        effectFlags: 0,
        ephemeralDuration: null,
      }),
    },
    participant: { findFirst: jest.fn<any>().mockResolvedValue(participant) },
    messageStatusEntry: { findFirst: jest.fn<any>().mockResolvedValue(null) },
    conversationShareLink: {
      findMany: jest.fn<any>().mockResolvedValue(
        input.link === null
          ? []
          : [{ id: LINK_ID, expiresAt: null, isActive: true, guestRevocationPendingAt: null, ...input.link }],
      ),
      findUnique: jest.fn<any>().mockResolvedValue(input.link === null ? null : { allowViewHistory: true, ...input.link }),
    },
  };
  const authContext = isGuest
    ? { isAuthenticated: true, isAnonymous: true, participantId: GUEST_PARTICIPANT, userId: GUEST_PARTICIPANT }
    : { isAuthenticated: true, isAnonymous: false, userId: MEMBER_USER };
  return () =>
    resolveAttachmentReadVerdict(
      { authContext } as unknown as FastifyRequest,
      { messageId: MESSAGE_ID, uploadedBy: '507f1f77bcf86cd799439015' } as never,
      prisma as never,
    );
}

describe('la lecture d’un fichier et la mort du lien d’entrée', () => {
  it('REFUSE l’invité sans compte dont le lien vient d’être FERMÉ', async () => {
    expect(await setup({ reader: 'guest', link: { isActive: false } })()).toBe('forbidden');
  });

  it('REFUSE l’invité sans compte dont la ligne de lien a DISPARU', async () => {
    expect(await setup({ reader: 'guest', link: null })()).toBe('forbidden');
  });

  it('REFUSE l’invité sans compte entré avant une révocation EN ATTENTE', async () => {
    expect(await setup({ reader: 'guest', link: { guestRevocationPendingAt: ago(60_000) } })()).toBe('forbidden');
  });

  it('REFUSE l’invité sans compte dont le lien est ÉCHU — régime inchangé', async () => {
    expect(await setup({ reader: 'guest', link: { expiresAt: ago(1) } })()).toBe('forbidden');
  });

  it('SERT l’invité sans compte sous un lien vivant', async () => {
    expect(await setup({ reader: 'guest', link: {} })()).not.toBe('forbidden');
  });

  it('SERT l’INSCRIT entré par un lien fermé — décision #20896 (2), pas un oubli', async () => {
    expect(await setup({ reader: 'member', link: { isActive: false } })()).not.toBe('forbidden');
  });

  it('REFUSE l’INSCRIT dont le lien est ÉCHU — le seul régime qui l’a toujours visé', async () => {
    expect(await setup({ reader: 'member', link: { expiresAt: ago(1) } })()).toBe('forbidden');
  });
});
