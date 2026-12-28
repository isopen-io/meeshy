import type { FastifyInstance } from 'fastify';
import { Prisma } from '@meeshy/shared/prisma/client';
import type { CursorKey, SyncCursor } from './cursor';
import { encodeSyncCursor } from './cursor';
import type { SyncIdentity } from './identity';
import { resolveSyncMembership, type SyncMembership } from './membership';
import { trimToByteBudget, SYNC_MAX_PAGE_BYTES, MAX_ITEMS_PER_COLLECTION } from './budget';
import { makeSyncCollectionSchema, type SyncCollectionResult } from './schema-shared';
import { selectForFields, restrictFields, type ColumnPlan, type FieldSet } from '../../utils/sparse-fieldset';
import { participantProfileDecor } from '../../services/appearance/profileDecor';
import { startupPackIndex } from '../../services/packs/PackIndex';
import { participantProfileDecorSchema } from '@meeshy/shared/types/api-schemas';
import { EXTERNAL_CONVERSATION_TYPE } from '@meeshy/shared/types/external-conversation';
import { emptyDirectVisibility } from '../conversations/utils/list-viewer-scope';
import { memberCountsServedTo } from './conversation-member-counts';
import { byUpdate, changedSince, loadOwnClocks, readPageWithOwnClocks, type OwnClocks } from '../../services/conversations/ownClock';
import { loadPreferenceMoves, withPreferenceMoves } from '../../services/conversations/preferenceMoves';
import { LIST_ROW, listedRoles, readListRowPage, syncConversationRowSchema, type ChangedConversations, type ListRowRequest } from './conversation-list-rows';

/**
 * Collection `conversations` de `/sync` (issue #4171, critère 1) — même forme
 * que `messages` : `added`/`modified` par watermark `createdAt`/`updatedAt`,
 * RLS fail-closed par appartenance, budget d'octets partagé, keyset
 * `(updatedAt, id)`.
 *
 * `historyFloor` (`routes/sync/membership.ts`) ne s'applique PAS ici, par
 * choix documenté : le plancher d'un lien sans historique retient le contenu
 * des vieux MESSAGES, jamais l'existence de la conversation elle-même (titre,
 * avatar, effectif) — un participant qui vient de rejoindre voit la
 * conversation en entier, seuls ses vieux messages lui restent fermés.
 */

/**
 * Identité minimale de l'AUTRE participant d'un direct (issue #6827, piste 2
 * — l'alternative étroite, pas le roster complet de la collection
 * `participants`). Bornée à DEUX lignes (`take: 2`), sans AUCUN champ de
 * présence (`isOnline`/`lastActiveAt`) — cette ligne ne sert pas un profil de
 * tiers au sens de la règle du dépôt (`services/gateway/CLAUDE.md` § « Toute
 * porte qui sort un profil de TIERS filtre sa présence »), elle sert une
 * IDENTITÉ, jamais un état. `servir()` plus bas vide ce champ pour tout type
 * autre que `direct` — le select tourne pour toutes les lignes (Prisma ne
 * conditionne pas un `select` par la valeur d'une colonne sœur dans un même
 * `findMany`), mais rien n'en sort côté groupe/communauté.
 */
const syncConversationOtherParticipantSelect = {
  where: { isActive: true },
  orderBy: { joinedAt: 'asc' as const },
  take: 2,
  select: {
    id: true,
    userId: true,
    displayName: true,
    avatar: true,
    user: {
      select: {
        id: true,
        username: true,
        displayName: true,
        avatar: true,
        // #10757 — chargé, jamais servi tel quel : composé en `profileDecor`.
        equippedAvatarRing: true,
      },
    },
  },
} satisfies Prisma.ParticipantFindManyArgs;

/**
 * Ce qu'un client doit recevoir pour afficher une entrée de liste de
 * conversations sans second appel : les champs de rendu de base (titre,
 * avatar, effectif, dernière activité) et le régime d'écriture/chiffrement
 * dont dépend l'UI du composer. Le contenu du dernier message n'est PAS
 * dupliqué ici — la collection `messages` du même appel `/sync` le porte déjà
 * (voir la note de partage du budget, `routes/sync/budget.ts`).
 */
export const syncConversationSelect = Prisma.validator<Prisma.ConversationSelect>()({
  id: true,
  identifier: true,
  type: true,
  title: true,
  description: true,
  avatar: true,
  banner: true,
  communityId: true,
  isActive: true,
  closedAt: true,
  // Demandée pour le vocabulaire de `?fields=`, jamais servie : la colonne est morte, `memberCountsServedTo` la remplace.
  memberCount: true,
  lastMessageAt: true,
  defaultWriteRole: true,
  isAnnouncementChannel: true,
  slowModeSeconds: true,
  encryptionMode: true,
  encryptionProtocol: true,
  autoTranslateEnabled: true,
  createdAt: true,
  updatedAt: true,
  participants: syncConversationOtherParticipantSelect,
});

type SyncConversation = Prisma.ConversationGetPayload<{ select: typeof syncConversationSelect }>;

/**
 * Ce que `?fields=conversations.…` peut nommer (#4173) — relevé
 * MÉCANIQUEMENT depuis le select, comme le schéma de réponse juste en dessous.
 */
export const SYNC_CONVERSATION_SERVED_FIELDS = Object.keys(syncConversationSelect) as readonly string[];

/**
 * Trois colonnes épinglées, pour la MÉCANIQUE de la page seulement : `id` +
 * `updatedAt` portent le keyset `(updatedAt, id)`, `createdAt` décide du
 * partage `added` / `modified`. Aucune n'est une garde de confidentialité ici —
 * la RLS de cette collection est un `where`, pas un champ.
 */
export const syncConversationPlan: ColumnPlan<typeof syncConversationSelect> = {
  full: syncConversationSelect,
  pinned: ['id', 'createdAt', 'updatedAt'],
};

/** `id` survit à la projection dans la ligne servie : sans lui, le client ne
 *  sait pas quelle entrée de sa liste il met à jour. `memberCountCapped` suit
 *  l'effectif qu'il qualifie : il n'existe que si `memberCount` est servi. */
const SYNC_CONVERSATION_SERVED_PINNED = ['id', 'memberCountCapped'] as const;

/** Clés relevées mécaniquement depuis `syncConversationSelect`, plus le drapeau
 *  de plafond, qui n'est la colonne de rien. */
const syncConversationSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    identifier: { type: 'string' },
    type: { type: 'string' },
    title: { type: 'string', nullable: true },
    description: { type: 'string', nullable: true },
    avatar: { type: 'string', nullable: true },
    banner: { type: 'string', nullable: true },
    communityId: { type: 'string', nullable: true },
    isActive: { type: 'boolean' },
    closedAt: { type: 'string', format: 'date-time', nullable: true },
    memberCount: { type: 'integer' },
    // « 199+ » : l'effectif dépasse ce que ce lecteur a le droit de lire. Absent sinon.
    memberCountCapped: { type: 'boolean' },
    lastMessageAt: { type: 'string', format: 'date-time' },
    defaultWriteRole: { type: 'string' },
    isAnnouncementChannel: { type: 'boolean' },
    slowModeSeconds: { type: 'integer' },
    encryptionMode: { type: 'string', nullable: true },
    encryptionProtocol: { type: 'string', nullable: true },
    autoTranslateEnabled: { type: 'boolean' },
    createdAt: { type: 'string', format: 'date-time' },
    updatedAt: { type: 'string', format: 'date-time' },
    /**
     * L'AUTRE participant d'un direct (issue #6827) — vide (`[]`) pour tout
     * autre type, jamais le roster complet. Décodée sans changement côté iOS :
     * `APIConversation.participants` existe déjà et `toConversation` en dérive
     * déjà `displayName`/`otherParticipant` — ce lot ne fait que le PEUPLER
     * pour le chemin `/sync`, qui ne le servait jamais.
     */
    participants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          userId: { type: 'string', nullable: true },
          displayName: { type: 'string', nullable: true },
          avatar: { type: 'string', nullable: true },
          // #10757 — le contour équipé du pair, comme `GET /conversations` : la
          // liste iOS se synchronise par ce chemin, et sans lui `toConversation`
          // effaçait le contour que la liste venait de recevoir.
          profileDecor: participantProfileDecorSchema,
          user: {
            type: 'object',
            nullable: true,
            properties: {
              id: { type: 'string' },
              username: { type: 'string', nullable: true },
              displayName: { type: 'string', nullable: true },
              avatar: { type: 'string', nullable: true },
            },
          },
        },
      },
    },
  },
} as const;

const leanCollectionSchema = makeSyncCollectionSchema(syncConversationSchema);
export const syncConversationCollectionSchema = {
  ...leanCollectionSchema,
  properties: { ...leanCollectionSchema.properties, row: syncConversationRowSchema },
} as const;

/**
 * Le stream `deleted` de `conversations` — et il ne signifie PAS « la ligne
 * `Conversation` a été supprimée » (elle ne l'est, en pratique, jamais : les
 * écrivains du dépôt CLÔTURENT via `closedAt`, ils ne suppriment pas la
 * ligne). Il signifie « CETTE conversation vient de quitter la LISTE du
 * lecteur » — parce qu'il l'a quittée, en a été banni, ou l'a effacée pour
 * lui — exactement le geste qu'un client doit traduire par « retirer
 * l'entrée de ma liste locale ».
 *
 * D'où une requête DISTINCTE de `resolveSyncMembership` : celle-ci filtre
 * `isActive: true` (« où suis-je encore ? ») quand ce stream veut l'INVERSE —
 * les lignes `Participant` du lecteur qui viennent de porter `leftAt`,
 * `bannedAt` ou `deletedForMe`, trois raisons de départ INDÉPENDANTES qui
 * n'ont pas de colonne `updatedAt` commune à trier. La pagination reste donc
 * volontairement simple (tri en mémoire par le plus tardif des trois, borné
 * par `cap`) : un compte quitte rarement des milliers de conversations à la
 * même fenêtre de rattrapage, contrairement aux messages.
 */
async function syncConversationDepartures(opts: {
  prisma: FastifyInstance['prisma'];
  identity: SyncIdentity;
  sinceDate: Date;
  scope?: string;
  cap: number;
  cursor?: CursorKey;
  /** Le lecteur siège-t-il ici par une AUTRE participation que celle-ci ? */
  seatedElsewhere: (conversationId: string, participantId: string) => boolean;
}): Promise<{ tombstones: Array<{ id: string; conversationId: string; deletedAt: Date }>; truncated: boolean; nextKey: CursorKey | undefined }> {
  const { prisma, identity, sinceDate, scope, cap, cursor } = opts;
  const floor = cursor ? new Date(cursor.u) : sinceDate;

  // Trois colonnes indépendantes peuvent porter le départ ; chacune a besoin de
  // SON propre couple (`gt`) / (`eq` + tiebreak `id`) — même patron que le
  // keyset `(updatedAt, id)` des messages, répété trois fois plutôt que
  // factorisé sur une colonne calculée que Mongo n'a pas. Sans le tiebreak, un
  // lot qui bannit N participants à la MÊME milliseconde (une action de
  // modération groupée) ferait sauter tout ce qui suit le premier de la page —
  // exactement le trou qu'un tri sur `updatedAt` seul ferait sur les messages.
  const rows = await prisma.participant.findMany({
    where: {
      ...(identity.kind === 'anonymous' ? { id: identity.participantId } : { userId: identity.userId }),
      ...(scope ? { conversationId: scope } : {}),
      OR: [
        { leftAt: { gt: floor } },
        { bannedAt: { gt: floor } },
        { deletedForMe: { gt: floor } },
        ...(cursor
          ? [
              { leftAt: floor, id: { gt: cursor.i } },
              { bannedAt: floor, id: { gt: cursor.i } },
              { deletedForMe: floor, id: { gt: cursor.i } },
            ]
          : []),
      ],
    },
    select: { id: true, conversationId: true, leftAt: true, bannedAt: true, deletedForMe: true },
    // Aucun tri composite DB n'est possible sur trois colonnes nullables
    // indépendantes (le keyset de `messages` trie SUR la colonne qu'il filtre ;
    // ici la clé de tri — le plus tardif des trois — est CALCULÉE). Le tri et
    // la coupe à `cap` se font donc en mémoire, après lecture. Cette borne
    // défensive protège seulement contre un compte pathologique : à la
    // différence des messages, le nombre de conversations qu'un compte a pu
    // quitter est borné par son historique d'appartenance, pas par le trafic —
    // aucun témoin de ce lot n'a mesuré le besoin d'une pagination exacte ici.
    take: MAX_ITEMS_PER_COLLECTION * 10,
  });

  const withDepartedAt = rows
    .map((row) => {
      const dates = [row.leftAt, row.bannedAt, row.deletedForMe].filter((d): d is Date => d !== null);
      const departedAt = dates.reduce((latest, d) => (d > latest ? d : latest), dates[0] as Date);
      return { id: row.conversationId, conversationId: row.conversationId, deletedAt: departedAt, cursorId: row.id };
    })
    .sort((a, b) => a.deletedAt.getTime() - b.deletedAt.getTime() || a.cursorId.localeCompare(b.cursorId));

  const truncated = withDepartedAt.length > cap;
  const page = truncated ? withDepartedAt.slice(0, cap) : withDepartedAt;
  const last = page[page.length - 1];

  return {
    // #26643 — une participation close à côté d'une vivante n'est pas une sortie. Le curseur, lui, avance sur la page lue.
    tombstones: page
      .filter(({ conversationId, cursorId }) => !opts.seatedElsewhere(conversationId, cursorId))
      .map(({ id, conversationId, deletedAt }) => ({ id, conversationId, deletedAt })),
    truncated,
    nextKey: last ? { u: last.deletedAt.toISOString(), i: last.cursorId } : cursor,
  };
}

type ChangedWindow = {
  readonly identity: SyncIdentity;
  readonly membership: SyncMembership;
  readonly clocks: OwnClocks;
  readonly where: Prisma.ConversationWhereInput;
  readonly cap: number;
};

/** Ce que « a changé » veut dire pour ce lecteur, quelle que soit la ligne servie. */
const changedWhere = (window: {
  readonly identity: SyncIdentity;
  readonly clocks: OwnClocks;
  /** #26643 — les conversations de ses horloges PROPRES : une préférence date une ligne, elle ne la rend pas visible. */
  readonly ownIds: readonly string[];
  readonly conversationIds: readonly string[];
  readonly sinceDate: Date;
  readonly cursor?: CursorKey;
  readonly servesExternal?: boolean;
}): Prisma.ConversationWhereInput => ({
  id: { in: [...window.conversationIds] },
  ...(window.servesExternal ? {} : { type: { not: EXTERNAL_CONVERSATION_TYPE } }),
  // #26042 — une conversation silencieuse n'existe que chez qui l'a créée, comme dans la liste.
  ...(window.identity.kind === 'user' ? { AND: [{ OR: emptyDirectVisibility(window.identity.userId, window.ownIds) }] } : {}),
  ...changedSince(window.clocks, window.cursor ? { at: new Date(window.cursor.u), id: window.cursor.i } : { at: window.sinceDate }),
});

const withProfileDecor = (participants: SyncConversation['participants']): SyncConversation['participants'] =>
  participants.map((p) => {
    const profileDecor = participantProfileDecor(startupPackIndex(), p.user);
    return profileDecor === undefined ? p : { ...p, profileDecor };
  });

/**
 * La ligne MAIGRE. `participants` est lu pour CHAQUE ligne (Prisma ne conditionne pas un `select` par une colonne sœur)
 * et vidé AVANT le budget d'octets pour tout type autre que `direct`. Il est `undefined` quand `?fields=` l'a exclu.
 * #10205 — un invité (sans compte) ne reçoit ni effectif ni membres.
 */
async function readLeanPage(
  prisma: FastifyInstance['prisma'],
  { identity, membership, clocks, where, cap }: ChangedWindow,
  fields: FieldSet,
): Promise<ChangedConversations> {
  const readRows = (clause: Prisma.ConversationWhereInput, { take }: { readonly take: number }) => prisma.conversation.findMany({
    where: clause,
    select: selectForFields(syncConversationPlan, fields),
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take,
  });
  const read = await readPageWithOwnClocks({ clocks, where, read: readRows, compare: byUpdate, take: cap + 1 });
  const viewerIsGuest = identity.kind === 'anonymous';
  const keptRows = read.slice(0, cap);
  const countServed = identity.kind === 'user' && keptRows.some((row) => row.memberCount !== undefined)
    ? await memberCountsServedTo(
        prisma,
        { userId: identity.userId, conversationRoles: new Map(membership.memberships.map((m) => [m.conversationId, m.role ?? null])) },
        keptRows.map((row) => row.id),
      )
    : null;
  const budgeted = trimToByteBudget(keptRows.map((row) => {
    const scoped = row.participants === undefined
      ? row
      : row.type === 'direct' && !viewerIsGuest
        ? { ...row, participants: withProfileDecor(row.participants) }
        : { ...row, participants: [] as typeof row.participants };
    if (!viewerIsGuest) return countServed ? { ...scoped, ...countServed(row.id) } : scoped;
    const { memberCount: _memberCount, ...withoutCount } = scoped;
    return withoutCount as typeof scoped;
  }), SYNC_MAX_PAGE_BYTES);
  return {
    rows: budgeted.page.map((row) => ({
      createdAt: row.createdAt,
      served: restrictFields(row as unknown as Record<string, unknown>, fields, SYNC_CONVERSATION_SERVED_PINNED),
    })),
    closed: [],
    last: budgeted.page[budgeted.page.length - 1],
    truncated: read.length > cap || budgeted.truncated,
  };
}

const NOTHING_CHANGED: ChangedConversations = { rows: [], closed: [], last: undefined, truncated: false };

export async function syncConversations(opts: {
  prisma: FastifyInstance['prisma'];
  identity: SyncIdentity;
  sinceDate: Date;
  cap: number;
  scope?: string;
  cursor?: SyncCursor;
  /** `?fields=conversations.…` déjà analysé — `null` ⇒ le profil par défaut. */
  fields?: FieldSet;
  /**
   * #17117 / #9223 — le client annonce-t-il `external-conversations` ? Sans
   * lui (défaut), aucune conversation `external` n'est servie : le client iOS
   * publié la rendrait en tête-à-tête sans interlocuteur.
   */
  servesExternal?: boolean;
  /** #26660 — présent quand la page doit porter la ligne de `GET /conversations`. */
  listRow?: ListRowRequest;
}): Promise<SyncCollectionResult<Record<string, unknown>>> {
  const { prisma, identity, sinceDate, cap, scope, cursor, listRow } = opts;

  const membership = await resolveSyncMembership({ prisma, identity, scope });

  // Même quand l'appelant n'appartient plus à AUCUNE conversation active, ses
  // départs récents restent à annoncer — un client qui vient de tout quitter
  // doit encore recevoir les tombstones qui vident sa liste locale.
  const departures = await syncConversationDepartures({
    prisma, identity, sinceDate, scope, cap, cursor: cursor?.d,
    seatedElsewhere: (conversationId, participantId) =>
      membership.memberships.some((m) => m.conversationId === conversationId && m.id !== participantId),
  });

  const readChanged = async (): Promise<ChangedConversations> => {
    const userId = identity.kind === 'user' ? identity.userId : null;
    const [ownClocks, moves] = await Promise.all([
      loadOwnClocks(prisma, userId),
      loadPreferenceMoves(prisma, { userId, since: cursor?.c ? new Date(cursor.c.u) : sinceDate }),
    ]);
    const clocks = withPreferenceMoves(ownClocks, moves);
    const window = { identity, clocks, ownIds: [...ownClocks.keys()], sinceDate, cursor: cursor?.c, servesExternal: opts.servesExternal };
    if (!listRow) {
      const where = changedWhere({ ...window, conversationIds: membership.conversationIds });
      return readLeanPage(prisma, { identity, membership, clocks, where, cap }, opts.fields ?? null);
    }
    const roleIn = await listedRoles(prisma, listRow.viewerId);
    const where = changedWhere({ ...window, conversationIds: membership.conversationIds.filter((id) => roleIn.has(id)) });
    return readListRowPage(prisma, listRow, { clocks, where, cap, roleIn });
  };
  // Aucune conversation active : soit l'appelant n'en a AUCUNE, soit toutes ont
  // dû être retirées faute de plancher lisible (`droppedCount > 0`).
  const changed = membership.conversationIds.length === 0 ? NOTHING_CHANGED : await readChanged();

  const truncated = changed.truncated || membership.droppedCount > 0 || departures.truncated;
  // Rien de neuf sur `changed` ⇒ la position entrante est conservée.
  const cKey: CursorKey | undefined = changed.last
    ? { u: changed.last.updatedAt.toISOString(), i: changed.last.id }
    : cursor?.c;
  const nextKey: Record<string, CursorKey> = {
    ...(cKey ? { c: cKey } : {}),
    ...(departures.nextKey ? { d: departures.nextKey } : {}),
  };
  return {
    ...(listRow ? { row: LIST_ROW } : {}),
    added: changed.rows.filter((row) => row.createdAt > sinceDate).map((row) => row.served),
    modified: changed.rows.filter((row) => row.createdAt <= sinceDate).map((row) => row.served),
    deleted: [...departures.tombstones, ...changed.closed],
    truncated,
    nextCursor: truncated ? encodeSyncCursor(nextKey) : null,
  };
}
