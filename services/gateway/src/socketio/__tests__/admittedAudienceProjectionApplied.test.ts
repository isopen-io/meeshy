/**
 * La porte des liens ne vise pas la même population selon la mort du lien
 * (#20896), donc elle a besoin de `userId` — et **le TYPE ne l'exige que de
 * deux de ses quatre appelants.**
 *
 * `scanLiveParticipants<Row>(prisma, id, select: Record<string, unknown>, …)`
 * rend `(await findMany({ select })) as Row[]` : le `select` n'est pas lié au
 * type, et `Row` est DÉCLARÉ par l'appelant. Retirer `userId: true` des deux
 * `select` qui passent par ce scan compile donc à zéro erreur — mesuré par
 * l'audit adversarial de #20896 — et la panne qui s'ensuit est la PIRE des
 * deux : sous la loi corrigée (`userId != null` ⇒ compte prouvé), un porteur
 * dont la colonne n'arrive pas passe pour un INSCRIT… non, pour un porteur SANS
 * compte, et les trois morts nouvelles **éjectent alors les inscrits
 * légitimes** de l'audience de diffusion.
 *
 * Les témoins qui existaient n'attrapaient cette mutation que par le NOMMAGE
 * des rooms (`user:p-hote` au lieu de `user:u-hote`), jamais par la loi
 * d'admission : un chemin futur dont le nom de room ne dépend pas de `userId`
 * ne serait gardé par rien.
 *
 * Le double de ce fichier **APPLIQUE la projection** — c'est la leçon de #20855
 * (« un double qui route sur une projection parie », son jumeau : un double
 * aveugle au `select` laisse tous les témoins verts pendant qu'en production
 * Prisma ne rend pas la colonne). Asserter sur la REQUÊTE ne suffirait pas :
 * on mesurerait la popularité d'une colonne, pas la loi qu'elle décide.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { loadAdmittedAudience } from '../conversationAudienceRooms';
import { readerSignedTargets } from '../readerSignedDelivery';

const CONVERSATION = '507f1f77bcf86cd799439012';
const LINK = '507f1f77bcf86cd799439020';
const NOW = new Date('2026-11-29T10:00:00.000Z');

/** Un INSCRIT entré par lien : `type: 'user'`, `shareLinkId` posé pour toujours. */
const MEMBER = {
  id: 'p-member',
  userId: 'u-member',
  shareLinkId: LINK,
  joinedAt: new Date(NOW.getTime() - 86_400_000),
};

/**
 * Le double qui APPLIQUE le `select` : il ne rend que les clés projetées, comme
 * Prisma. Une colonne absente du `select` est absente de la ligne.
 */
const projectingPrisma = (rows: readonly Record<string, unknown>[], link: Record<string, unknown>) => ({
  participant: {
    findMany: jest.fn(async ({ select }: { select?: Record<string, unknown> }) =>
      rows.map((row) =>
        Object.fromEntries(Object.entries(row).filter(([key]) => select?.[key] === true)),
      ),
    ),
  },
  conversationShareLink: { findMany: jest.fn(async () => [link]) },
});

describe('l’audience ADMISE sert l’inscrit entré par un lien FERMÉ — si et seulement si `userId` est projeté', () => {
  it('le sert, et ne le met pas dans le complément', async () => {
    const prisma = projectingPrisma([MEMBER], { id: LINK, expiresAt: null, isActive: false, guestRevocationPendingAt: null });
    const audience = await loadAdmittedAudience(prisma as never, CONVERSATION, { now: NOW });
    expect(audience.targets.map((t) => t.id)).toEqual(['p-member']);
    expect([...audience.excludedKeys]).toEqual([]);
  });

  it('et la remise des adresses SIGNÉES le sert aussi', async () => {
    const prisma = projectingPrisma([MEMBER], { id: LINK, expiresAt: null, isActive: false, guestRevocationPendingAt: null });
    const targets = await readerSignedTargets(prisma as never, {
      conversationId: CONVERSATION,
      message: { attachments: [{ isReaderBound: true }] } as never,
      attachments: [{ isReaderBound: true }],
      signer: (() => 'https://signed') as never,
      now: NOW,
    });
    expect((targets?.targets ?? []).map((t) => t.participantId)).toEqual(['p-member']);
  });

  it('un porteur SANS COMPTE du même lien fermé est, lui, écarté — la loi vise bien une population', async () => {
    const prisma = projectingPrisma(
      [MEMBER, { id: 'p-guest', userId: null, shareLinkId: LINK, joinedAt: MEMBER.joinedAt }],
      { id: LINK, expiresAt: null, isActive: false, guestRevocationPendingAt: null },
    );
    const audience = await loadAdmittedAudience(prisma as never, CONVERSATION, { now: NOW });
    expect(audience.targets.map((t) => t.id)).toEqual(['p-member']);
    expect([...audience.excludedKeys]).toEqual(['p-guest']);
  });
});

describe('et le troisième `select` — celui du scan ADMIS des lecteurs de traduction', () => {
  // Son harnais exige d'atteindre la branche `readers` (plancher d'historique) ;
  // la PROPRIÉTÉ qu'on garde ici est la seule dont la loi dépend, et elle est
  // vérifiable à la source. Ce témoin est le piège armé : le jour où quelqu'un
  // retire la colonne, il l'oblige à voir que la loi d'admission en dépend.
  it('projette `userId`, sans quoi les inscrits de son audience seraient écartés', () => {
    const source = readFileSync(join(__dirname, '..', 'translationReaders.ts'), 'utf8');
    // La FENÊTRE est bornée aux deux étiquettes qui l'encadrent. Un `slice`
    // jusqu'à la fin du fichier passait au VERT sous la mutation : il trouvait
    // le `userId: true` d'un AUTRE `select` (celui du scan des actifs, deux
    // lignes plus haut). Un témoin de source se mesure sous la mutation qu'il
    // prétend voir, sans quoi il atteste la popularité d'une chaîne.
    const start = source.indexOf("'translation-readers-active'");
    const end = source.indexOf("'translation-readers-admitted'");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).toContain('userId: true');
  });
});

describe('et le site où la régression du constat 1 vivait — un lien MARQUÉ dont `joinedAt` n’est pas projeté', () => {
  // Seconde passe de l'audit (N4) : la régression a été mesurée à CE site, et
  // n'y avait aucun témoin — les suites de la LOI et de la PORTE la gardaient,
  // pas l'audience. Sous un fail-close explicite sur l'état NON LU, elles
  // tombent et celle-ci restait VERTE : un lot futur qui « sécurise » la loi
  // rendrait donc le noir total du temps réel à ce nouveau venu, tout au vert.
  const MARKED = { id: LINK, expiresAt: null, isActive: true, guestRevocationPendingAt: new Date(NOW.getTime() - 3_600_000) };

  it('sert le porteur SANS COMPTE entré après la réouverture, comme la garde commune l’admet', async () => {
    const guest = { id: 'p-newcomer', userId: null, shareLinkId: LINK, joinedAt: new Date(NOW.getTime() - 60_000) };
    const prisma = projectingPrisma([guest], MARKED);
    const audience = await loadAdmittedAudience(prisma as never, CONVERSATION, { now: NOW });
    expect(audience.targets.map((t) => t.id)).toEqual(['p-newcomer']);
    expect([...audience.excludedKeys]).toEqual([]);
  });

  it('et la remise des adresses SIGNÉES le sert aussi', async () => {
    const guest = { id: 'p-newcomer', userId: null, shareLinkId: LINK, joinedAt: new Date(NOW.getTime() - 60_000) };
    const prisma = projectingPrisma([guest], MARKED);
    const targets = await readerSignedTargets(prisma as never, {
      conversationId: CONVERSATION,
      message: { attachments: [{ isReaderBound: true }] } as never,
      attachments: [{ isReaderBound: true }],
      signer: (() => 'https://signed') as never,
      now: NOW,
    });
    expect((targets?.targets ?? []).map((t) => t.participantId)).toEqual(['p-newcomer']);
  });
});
