/**
 * UNE LISTE DE MENTIONNABLES ILLISIBLE N'ÉTABLIT RIEN (#23587).
 *
 * `loadMentionParticipants` enveloppait sa lecture dans un `catch` qui rend
 * `[]`. Un `[]` n'est pas une erreur : c'est une conversation sans membre
 * mentionnable — le cas nominal de l'immense majorité des messages. Le même
 * vide disait donc deux choses, et `computeValidatedMentions` le rendait sous
 * un verdict `reconciled: true` : « ÉTABLI, ce message ne nomme personne ».
 *
 * Trois conséquences MESURÉES, et la troisième était hors de l'issue :
 *
 * 1. À la CRÉATION, la mention est perdue — et l'échec est blanchi en verdict
 *    établi, que l'appelant recopie dans sa réponse et dans sa diffusion
 *    socket. Le doc-comment de `reconciled` décrit exactement ce piège
 *    (« le client cache le vide … et la mention disparaît quand même ») ; il
 *    était ouvert une couche plus bas que là où il est écrit.
 *
 * 2. À la CRÉATION, la mention peut atteindre **QUELQU'UN D'AUTRE.** Mesuré
 *    sur la chaîne réelle : sans participants, `parseMentions('@Alice
 *    Dupont')` rend `['@Alice']` (l'espace n'est pas un caractère de nom),
 *    `extractMentionsWithParticipants` en retire le `@` et rend `['alice']`,
 *    et `resolveUsernames` apparie ce handle au compte dont le username EST
 *    `alice` — un membre DIFFÉRENT d'Alice Dupont, qui reçoit alors la ligne
 *    `Mention`, le surlignage servi à tout le fil, et la notification qui
 *    perce la sourdine. Avec la liste LISIBLE, la même phrase rend
 *    `['adupont']`, la bonne personne. **Ce n'est donc pas une perte, c'est une
 *    MÉPRISE**, et la raison écrite sur le site (« perdre les mentions par nom
 *    d'affichage vaut mieux que perdre le message ») ne la couvrait pas :
 *    elle décrivait une perte que le code ne faisait pas.
 *
 * 3. À l'ÉDITION, c'est DESTRUCTEUR. `replaceMessageMentions` déduit « qui est
 *    parti » de la différence avec l'ensemble précédent : un vide non établi
 *    fait de TOUS les mentionnés des partants, donc supprime toutes les lignes
 *    `Mention` du message et vide `validatedMentions`. Son propre commentaire
 *    porte la règle — la lecture de l'ensemble précédent est DANS le `try`
 *    parce que « en échec, la réconciliation ne peut plus garantir qu'elle ne
 *    détruit rien, donc elle s'abstient » — et #14183 l'avait déjà appliquée à
 *    la lecture de l'EXPÉDITEUR. La lecture des MENTIONNABLES, la troisième du
 *    même calcul, ne l'avait pas.
 *
 * > Un `catch` large sur une fonction qui peut légitimement rendre « rien »
 * > transforme tout défaut en résultat vide plausible — et la question qui
 * > discrimine n'est pas « ce `catch` rend-il vide ? » mais **« ce vide
 * > DÉCIDE-t-il de qui reçoit quelque chose ? »**.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { MentionService } from '../../../../services/MentionService';
import { replaceMessageMentions, resolveMessageMentions } from '../../../../services/messaging/messageMentions';

const CONV = '6a00000000000000000000c1';
const SENDER_PARTICIPANT = '6a00000000000000000000p1';
const SENDER_USER = '507f1f77bcf86cd799439000';
/** Alice Dupont, celle que l'auteur a nommée — username `adupont`. */
const DUPONT = '507f1f77bcf86cd799439001';
/** Un AUTRE membre, dont le username est `alice`. */
const OTHER_ALICE = '507f1f77bcf86cd799439002';

type World = {
  readonly audience: 'unreadable' | 'readable' | 'empty';
  readonly previous?: readonly string[];
};

const mentionable = [
  { userId: DUPONT, displayName: null, user: { id: DUPONT, username: 'adupont', displayName: 'Alice Dupont' } },
  { userId: OTHER_ALICE, displayName: null, user: { id: OTHER_ALICE, username: 'alice', displayName: 'Alice Other' } },
];

const world = (params: World) => {
  const members = params.audience === 'empty' ? [] : mentionable;
  const createMentions = jest.fn(async (_id: string, _ids: readonly string[]) => undefined);
  const deleteMany = jest.fn(async (_args: unknown) => ({ count: 1 }));
  const update = jest.fn(async (_args: unknown) => undefined);

  const prisma = {
    participant: {
      findMany: jest.fn(async () => {
        if (params.audience === 'unreadable') throw new Error('ECONNRESET');
        return params.audience === 'readable' ? mentionable : [];
      }),
      findUnique: jest.fn(async () => ({
        userId: SENDER_USER,
        isActive: true,
        bannedAt: null,
        conversationId: CONV,
      })),
    },
    mention: { findMany: jest.fn(async () => (params.previous ?? []).map((id) => ({ mentionedUserId: id }))), deleteMany },
    message: { update },
    user: { findMany: jest.fn(async () => []) },
  } as never;

  // Le parseur est le VRAI : c'est sa chaîne qui produit la méprise, donc elle
  // ne peut pas être doublée. Seules ses lectures de base le sont.
  const parser = new MentionService({} as never);

  const mentionService = {
    extractMentionsWithParticipants: (content: string, participants: never[]) =>
      parser.extractMentionsWithParticipants(content, participants),
    resolveUsernames: async (usernames: string[]) => {
      const found = new Map<string, { id: string; username: string }>();
      for (const username of usernames) {
        const match = mentionable.find((m) => m.user.username === username.toLowerCase());
        if (match) found.set(username.toLowerCase(), { id: match.user.id, username: match.user.username });
      }
      return found;
    },
    // `validateMentionPermissions` fait sa PROPRE lecture (`PARTICIPATION_VIVANTE`),
    // indépendante de celle des mentionnables : elle ne tombe pas avec elle, et
    // c'est ce qui rend la méprise atteignable. Elle borne aux membres RÉELS de
    // la conversation — vides dans le monde « sans membre mentionnable ».
    validateMentionPermissions: async (_conversationId: string, ids: string[]) => ({
      validUserIds: ids.filter((id) => members.some((m) => m.user.id === id)),
    }),
    createMentions,
  } as never;

  return { prisma, mentionService, createMentions, deleteMany, update };
};

const message = { id: 'm1', conversationId: CONV, senderId: SENDER_PARTICIPANT };

describe('à la CRÉATION, une liste de mentionnables illisible (#23587)', () => {
  it('n’établit rien — l’appelant garde ce que la base porte, au lieu de propager un vide', async () => {
    const w = world({ audience: 'unreadable' });

    const result = await resolveMessageMentions({
      prisma: w.prisma,
      mentionService: w.mentionService,
      message,
      content: 'salut @Alice Dupont',
    });

    expect(result.reconciled).toBe(false);
    expect(result.validatedUserIds).toEqual([]);
    expect(w.createMentions).not.toHaveBeenCalled();
    expect(w.update).not.toHaveBeenCalled();
  });

  it('ne nomme SURTOUT pas quelqu’un d’autre : `@Alice Dupont` ne devient pas le membre dont le username est `alice`', async () => {
    const w = world({ audience: 'unreadable' });

    await resolveMessageMentions({
      prisma: w.prisma,
      mentionService: w.mentionService,
      message,
      content: 'salut @Alice Dupont',
    });

    expect(w.createMentions).not.toHaveBeenCalled();
  });

  it('une liste LISIBLE nomme la bonne personne — la garde est une FORME, pas un filtre de plus', async () => {
    const w = world({ audience: 'readable' });

    const result = await resolveMessageMentions({
      prisma: w.prisma,
      mentionService: w.mentionService,
      message,
      content: 'salut @Alice Dupont',
    });

    expect(result.reconciled).toBe(true);
    expect(result.validatedUserIds).toEqual([DUPONT]);
    expect(w.createMentions).toHaveBeenCalledWith('m1', [DUPONT]);
  });

  it('une conversation sans membre mentionnable reste un verdict ÉTABLI et vide', async () => {
    const w = world({ audience: 'empty' });

    const result = await resolveMessageMentions({
      prisma: w.prisma,
      mentionService: w.mentionService,
      message,
      content: 'salut @Alice Dupont',
    });

    expect(result.reconciled).toBe(true);
    expect(result.validatedUserIds).toEqual([]);
    expect(w.createMentions).not.toHaveBeenCalled();
  });
});

describe('à l’ÉDITION, une liste de mentionnables illisible (#23587)', () => {
  it('ne détruit pas les mentions déjà établies — la même abstention que #14183 sur l’expéditeur', async () => {
    const w = world({ audience: 'unreadable', previous: [DUPONT] });

    const result = await replaceMessageMentions({
      prisma: w.prisma,
      mentionService: w.mentionService,
      message,
      content: 'salut @Alice Dupont, ça va ?',
    });

    expect(w.deleteMany).not.toHaveBeenCalled();
    expect(w.update).not.toHaveBeenCalled();
    expect(result.reconciled).toBe(false);
  });

  it('réconcilie normalement quand la liste est lisible', async () => {
    const w = world({ audience: 'readable', previous: [OTHER_ALICE] });

    const result = await replaceMessageMentions({
      prisma: w.prisma,
      mentionService: w.mentionService,
      message,
      content: 'salut @Alice Dupont, ça va ?',
    });

    expect(result.reconciled).toBe(true);
    expect(result.validatedUserIds).toEqual([DUPONT]);
    expect(w.deleteMany).toHaveBeenCalled();
  });
});
