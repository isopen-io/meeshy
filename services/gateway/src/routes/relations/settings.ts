import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  RELATION_RITUAL_SHARES,
  RELATION_RITUAL_SHARE_WITHDRAWN_AT,
  relationPersonSettingsUpdateSchema,
  type RelationPersonSettings,
  type RelationRitualShare,
} from '@meeshy/shared/types/relation-person-settings';
import { appVersionFloorPreHandler } from '../../middleware/app-version-floor';
import { ritualShareWithdrawalOf } from '../../services/relations/ritualShareWithdrawal';
import { teamMayGrantShares } from '../../services/relations/teamShareGrant';
import { stopBringsOnBlock } from '../../services/bring/bringService';
import { cutTalkiesOnBlock, talkieCutDepsOf } from '../../services/talkie/talkieCut';
import { logError } from '../../utils/logger';
import { captureNowPlayingBefore, refreshNowPlayingAfter } from '../../services/nowPlaying/nowPlayingDeps';
import { emitRelationSettingsChanged, relationIoOf } from '../../socketio/relationEvents';
import { refreshInactivityServedAfter } from '../../services/inactivityCheck/inactivityDeps';
import { refreshBloodDistanceBetweenOf } from '../../services/bloodDistance/bloodDistanceDeps';
import { sendBadRequest, sendInternalError, sendNotFound, sendSuccess } from '../../utils/response';
import { resolveRelationAccess } from '@meeshy/shared/utils/relation-access';
import { declaredAgeClass } from '@meeshy/shared/utils/age';
import { ACCOUNT_STATE_SELECT, lawRoleOf } from '../../services/relations/usableAccount';
import { niveauEffectifUniforme } from '../../services/friendship';
import { isBlockedBetween } from '../../utils/blocking';
import { bringDepsOf, bringQuotaOf } from '../bring';
import { bloodLockStateBetween, type BloodLockState } from '../../services/relations/bloodLock';
import { relationLevelIfAtLeast } from '@meeshy/shared/types/relation';
import { bloodLockResponseProperties, sendBloodLocked } from './blood-lock';
import { errorResponses, otherUserOf, relationLimiter, userIdParams } from './shared';
import { bloodProximityRetractorOf } from '../../services/bloodLocation/bloodProximityRetraction';
import { settleKnownPositionsAfter } from '../../services/locationAsk/locationAskDeps';
import { newsNotifyServed } from '../../services/relations/newsNotify';
import { sharedReads } from '../../services/relations/sharedReads';
import { inclusionProperties, settingsInclusion, type PersonSettingsBlocks } from './settings-inclusion';

/**
 * BLOQUER le Bring, le talkie ou les invitations « ensemble » ne s'écrit que pour une personne qui EXISTE et avec qui un lien
 * existe (Connaissance au moins, jugé par la loi) : aucune ligne pour un identifiant
 * quelconque. Inconnu, désactivé, sans lien ou bloqué (dans un sens ou l'autre) : le même 404, après les
 * mêmes quatre lectures, parties ensemble et sans condition (`niveauEffectifUniforme`) — le statut, le
 * corps et le nombre de lectures ne disent pas « on m'a bloqué » (#20502). Un RETRAIT de
 * partage ou un déblocage ne demandent aucun lien : ils ne touchent que MA ligne
 * existante, et ne la créent jamais (audit #14535 constat 1).
 *
 * La feature jugée est `dm.direct`, un OUTIL au plancher Connaissance : entre deux comptes
 * de l'équipe, qui peuvent se sonner sans lien, bloquer ces Bring doit s'écrire aussi
 * (#16623). Une audience (`audience.acquaintances`) resterait au lien réel. Elle se juge
 * dans les DEUX sens : on bloque ce qui vient de l'autre, et un collègue mineur déclaré
 * qui peut sonner un adulte doit pouvoir être bloqué par lui — un 404 dirait son âge.
 *
 * Accorder sa catégorie d'écoute (#13934) se juge sur `listening.category`, dans le sens
 * de ce qui part : l'autre VOIT, le propriétaire est vu.
 */
async function linkedPerson(
  prisma: FastifyInstance['prisma'],
  ownerId: string,
  otherId: string,
  feature: 'dm.direct' | 'listening.category' = 'dm.direct',
): Promise<boolean> {
  const [other, owner, level, blocked] = await Promise.all([
    prisma.user.findUnique({ where: { id: otherId }, select: { id: true, role: true, birthDate: true, ...ACCOUNT_STATE_SELECT } }),
    prisma.user.findUnique({ where: { id: ownerId }, select: { role: true, birthDate: true, ...ACCOUNT_STATE_SELECT } }),
    niveauEffectifUniforme(prisma, ownerId, otherId),
    isBlockedBetween(prisma, ownerId, otherId),
  ]);
  if (!other || other.deactivatedAt || blocked) return false;
  const now = new Date();
  const ownerSide = { id: ownerId, minor: declaredAgeClass(owner?.birthDate ?? null, now), role: lawRoleOf(owner) };
  const otherSide = { id: otherId, minor: declaredAgeClass(other.birthDate ?? null, now), role: lawRoleOf(other) };
  const opensFrom = (viewer: typeof ownerSide, target: typeof ownerSide): boolean =>
    resolveRelationAccess({
      viewerId: viewer.id,
      targetId: target.id,
      grantedByViewer: level,
      grantedByTarget: level,
      sharesCommunity: false,
      blockedEitherWay: blocked,
      viewerMinor: viewer.minor,
      targetMinor: target.minor,
      viewerRole: viewer.role,
      targetRole: target.role,
      feature,
      consent: 'granted',
    }).allowed;
  if (feature === 'listening.category') return opensFrom(otherSide, ownerSide);
  return opensFrom(ownerSide, otherSide) || opensFrom(otherSide, ownerSide);
}

const shareFlags = Object.fromEntries(RELATION_RITUAL_SHARES.map((share) => [share, { type: 'boolean' }])) as Record<
  (typeof RELATION_RITUAL_SHARES)[number],
  { type: 'boolean' }
>;

/**
 * Un partage ne se règle qu'à un booléen : `enum` SANS `type`, pour qu'AJV ne coerce pas
 * `"false"`, `null` ou `0` en `false` avant zod (audit #14535 constat 4). `true` n'est
 * accepté par le corps que pour être JUGÉ par la loi (#16642) : il ne s'écrit qu'entre
 * deux comptes de l'équipe.
 */
const shareFlagsUpdate = Object.fromEntries(RELATION_RITUAL_SHARES.map((share) => [share, { enum: [true, false] }]));

/** L'accord hors rituel (#16642) : le partage allumé, sa date de retrait effacée, et la date du consentement. */
const shareGrantOf = (granted: readonly RelationRitualShare[], now: Date): Record<string, boolean | Date | null> =>
  granted.length === 0
    ? {}
    : { consentedAt: now, ...Object.fromEntries(granted.flatMap((share) => [[share, true], [RELATION_RITUAL_SHARE_WITHDRAWN_AT[share], null]])) };

const settingsSchemaWith = (added: Readonly<Record<string, unknown>> = {}) => ({
  type: 'object',
  properties: {
    success: { type: 'boolean' },
    data: { type: 'object', properties: { userId: { type: 'string' }, bringBlocked: { type: 'boolean' }, talkieBlocked: { type: 'boolean' }, togetherBlocked: { type: 'boolean' }, bloodLocationMuted: { type: 'boolean' }, listeningCategoryShared: { type: 'boolean' }, newsNotify: { type: 'boolean' }, ...shareFlags, ...bloodLockResponseProperties, ...added } },
  },
}) as const;

const SETTINGS_SELECT = {
  bringBlockedAt: true, talkieBlockedAt: true, togetherBlockedAt: true, bloodLocationMutedAt: true, listeningCategoryShared: true, listeningTitleShared: true, locationShared: true, locationHistoryShared: true, proximityShared: true, newsNotify: true,
} as const;

type SettingsRow = { readonly bringBlockedAt: Date | null; readonly talkieBlockedAt: Date | null; readonly togetherBlockedAt: Date | null; readonly bloodLocationMutedAt: Date | null; readonly listeningCategoryShared: boolean | null; readonly newsNotify?: boolean | null } & Readonly<Record<(typeof RELATION_RITUAL_SHARES)[number], boolean>>;

/**
 * Ce que JE règle pour l'autre, tel que la loi l'APPLIQUE (#20361) : son Bring, son talkie et ses
 * invitations « ensemble » bloqués ou non, ce que je lui partage depuis le rituel, et la catégorie
 * d'écoute — active dès Proche tant que je ne l'ai pas retirée. Verrouillé au Sang (accord au palier
 * donné), tout est ouvert et `lockedByLevel` le dit : les interrupteurs n'existent plus.
 */
const servedSettings = (userId: string, row: SettingsRow | null, lock: BloodLockState, newsNotify: boolean): RelationPersonSettings => {
  // Une paire bloquée sert ce que sert un lien rompu : aucun défaut de niveau (ré-audit #20361, constat 4).
  const categoryDefault = row?.listeningCategoryShared == null && !lock.blocked && relationLevelIfAtLeast(lock.level, 'CLOSE') !== null;
  return {
    userId,
    bringBlocked: !lock.locked && Boolean(row?.bringBlockedAt),
    talkieBlocked: !lock.locked && Boolean(row?.talkieBlockedAt),
    togetherBlocked: !lock.locked && Boolean(row?.togetherBlockedAt),
    bloodLocationMuted: !lock.locked && Boolean(row?.bloodLocationMutedAt),
    listeningCategoryShared: lock.locked || row?.listeningCategoryShared === true || categoryDefault,
    ...(Object.fromEntries(RELATION_RITUAL_SHARES.map((share) => [share, (lock.locked && !lock.minorProtected) || row?.[share] === true])) as Record<(typeof RELATION_RITUAL_SHARES)[number], boolean>),
    newsNotify,
    lockedByLevel: lock.locked,
    bloodBundleAccepted: lock.bloodBundleAccepted && !lock.blocked,
    ritualSharesLocked: lock.locked && !lock.minorProtected,
  };
};

const serve = async (prisma: FastifyInstance['prisma'], ownerId: string, userId: string): Promise<RelationPersonSettings> => {
  const [row, lock] = await Promise.all([readSettings(prisma, ownerId, userId), bloodLockStateBetween(prisma, ownerId, userId)]);
  // #19434 — serai-je prévenu de SES publications ? Mon exception, sinon le défaut par cercle.
  const newsNotify = await newsNotifyServed(prisma, { readerId: ownerId, authorId: userId, exception: row?.newsNotify });
  return servedSettings(userId, row, lock, newsNotify);
};

const readSettings = (prisma: FastifyInstance['prisma'], ownerId: string, otherId: string): Promise<SettingsRow | null> =>
  prisma.relationFeatureSetting.findUnique({ where: { ownerId_otherId: { ownerId, otherId } }, select: SETTINGS_SELECT });

/**
 * Les RÉGLAGES PAR PERSONNE (#13936, spec § 4) : ce que JE règle pour quelqu'un —
 * `GET|PUT /relations/:userId/settings`. `bringBlocked` (#13936, D-3) et
 * `talkieBlocked` (#13935), `togetherBlocked` (#17023, les invitations « ensemble ») et
 * `bloodLocationMuted` (#19454, la position continue d'un Sang), quatre
 * préférences de RÉCEPTION actives par défaut et
 * bloquables par personne, et le RETRAIT des partages
 * consentis au rituel du Sang (#14401, RGPD art. 7(3)) : chacun se coupe à `false`,
 * un par un, sans quitter le Sang, et ne s'accorde jamais ici. Le retrait vaut tout
 * de suite : la ligne est écrite avant la réponse, datée par partage
 * (`*WithdrawnAt`), et tout relais de partage lit le consentement par
 * `relationConsentOf`, sans cache, à chaque émission. Le retrait et le Bring d'un
 * même corps partent en UNE écriture. Il se fait même quand le lien est tombé (aucun contrôle de lien,
 * aucune ligne créée : seule MA ligne existante change). Un
 * corps qui nomme un réglage inconnu est REFUSÉ (400) plutôt qu'ignoré : un
 * client ne doit jamais croire qu'il a réglé ce que le serveur ne sait pas tenir.
 *
 * Bloquer n'est notifié à personne ; un Bring de cette personne qui sonne, ou sa
 * voix qui passe, à cet instant s'arrête sur mes appareils.
 */
export function registerRelationSettings(fastify: FastifyInstance, blocks: PersonSettingsBlocks): void {
  const reads = relationLimiter(fastify, 'rel:settings:read:u', 120);
  const writes = relationLimiter(fastify, 'rel:settings:write:u', 30);

  fastify.get<{ Params: { userId: string }; Querystring: { include?: string } }>('/:userId/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, reads.middleware()],
    schema: {
      description: 'What I set for this person: bringBlocked, talkieBlocked, togetherBlocked, bloodLocationMuted (all open by default) and the shares I consented to at the Blood ritual. `?include=battery,sleep,…` adds `domains` (per domain, exactly the `data` of GET /relations/:userId/<domain>/settings, and of GET /me/location/blood-settings for blood-location) and `accessLevel` (that of GET /relations/:userId); an unknown name is ignored, and anything refused, rate-limited or failing is absent.',
      tags: ['relations'],
      summary: 'Per-person settings',
      params: userIdParams,
      querystring: { type: 'object', properties: { include: { type: 'string', maxLength: 512 } } },
      response: { 200: settingsSchemaWith(inclusionProperties(fastify, blocks)), ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { userId: string }; Querystring: { include?: string } }>, reply: FastifyReply) => {
    try {
      const otherId = otherUserOf(request, reply);
      if (otherId === null) return reply;
      const ownerId = request.user!.userId;
      const prisma = sharedReads(fastify.prisma);
      const [settings, added] = await Promise.all([
        serve(prisma, ownerId, otherId),
        settingsInclusion({ fastify, blocks, request, include: request.query.include, read: { prisma, ownerId, otherId, now: new Date() } }),
      ]);
      // Le réglage de position ne se garde nulle part (#19452) : la réponse qui le porte non plus.
      if (added.domains?.['blood-location'] !== undefined) reply.header('Cache-Control', 'private, no-store');
      return sendSuccess(reply, { ...settings, ...added });
    } catch (error) {
      logError(fastify.log, 'Read relation settings error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });

  fastify.put<{ Params: { userId: string } }>('/:userId/settings', {
    onRequest: [fastify.authenticate],
    preHandler: [appVersionFloorPreHandler, writes.middleware()],
    schema: {
      description: 'Set what I allow this person: { bringBlocked?, talkieBlocked?, togetherBlocked?, bloodLocationMuted? (stop receiving their continuous Blood location; their consent is untouched), newsNotify? (true: notified of their publications even outside their circle setting; false: never; null: back to their circle setting), listeningCategoryShared? (granted from Close), listeningTitleShared?, locationShared?, locationHistoryShared?, proximityShared? }. A ritual share can always be withdrawn (false); granting one (true) outside the ritual is accepted only between two team accounts (ANALYST and above), otherwise 400. Unknown settings are refused (400).',
      tags: ['relations'],
      summary: 'Update per-person settings',
      params: userIdParams,
      body: { type: 'object', minProperties: 1, properties: { bringBlocked: { type: 'boolean' }, talkieBlocked: { type: 'boolean' }, togetherBlocked: { type: 'boolean' }, bloodLocationMuted: { type: 'boolean' }, listeningCategoryShared: { type: 'boolean' }, newsNotify: { enum: [true, false, null] }, ...shareFlagsUpdate } },
      response: { 200: settingsSchemaWith(), ...errorResponses },
      security: [{ bearerAuth: [] }],
    },
  }, async (request: FastifyRequest<{ Params: { userId: string } }>, reply: FastifyReply) => {
    try {
      const otherId = otherUserOf(request, reply);
      if (otherId === null) return reply;
      const parsed = relationPersonSettingsUpdateSchema.safeParse(request.body);
      if (!parsed.success) return sendBadRequest(reply, 'Donnees invalides');

      const ownerId = request.user!.userId;
      const userId = otherId.toLowerCase();
      const { bringBlocked, talkieBlocked, togetherBlocked, bloodLocationMuted, listeningCategoryShared, newsNotify, ...requested } = parsed.data;
      const now = new Date();
      const shares = Object.keys(requested) as RelationRitualShare[];
      const granted = shares.filter((share) => requested[share] === true);
      const contradictory = granted.includes('listeningTitleShared') && listeningCategoryShared === false;
      const teamGrant = granted.length > 0 && !contradictory && (await teamMayGrantShares(fastify.prisma, { ownerId, otherId: userId, shares: granted, now }));
      if (granted.length > 0 && !teamGrant) return sendBadRequest(reply, 'Donnees invalides');
      // #20361 — entre Sangs, après MON accord au palier, rien ne se coupe : 409, rien n'est écrit.
      // Les partages du rituel (position, titre) d'un mineur déclaré restent hors du verrou (C7).
      const cutsLocked = bringBlocked === true || talkieBlocked === true || togetherBlocked === true || bloodLocationMuted === true
        || listeningCategoryShared === false;
      const cutsShares = shares.some((share) => requested[share] === false);
      const lock = cutsLocked || cutsShares ? await bloodLockStateBetween(fastify.prisma, ownerId, userId) : null;
      if (lock?.locked && (cutsLocked || !lock.minorProtected)) return sendBloodLocked(reply);
      // Le refus d'un mineur ne doit pas se lever tout seul à sa majorité : il efface son accord au
      // palier, et la carte B le lui redemandera (C7, décision B).
      const minorRevokesBundle = lock?.locked === true && lock.minorProtected && cutsShares;
      const current = await readSettings(fastify.prisma, ownerId, userId);
      // La catégorie est active dès Proche sans réglage : la retirer ÉCRIT le refus, même sans accord stocké.
      const categoryCut = listeningCategoryShared === false && current?.listeningCategoryShared !== false;
      // #19434 — suivre ou taire une personne n'est pas un partage : ni le verrou du Sang ni le rituel ne s'en mêlent,
      // mais l'exception ne s'écrit que pour une personne liée, comme un blocage.
      const blocking = bringBlocked === true || talkieBlocked === true || togetherBlocked === true || bloodLocationMuted === true
        || newsNotify !== undefined;
      const categoryNeedsRow = categoryCut && !current;
      const granting = listeningCategoryShared === true;
      const [linked, close] = await Promise.all([
        blocking || categoryNeedsRow ? linkedPerson(fastify.prisma, ownerId, userId) : false,
        granting ? linkedPerson(fastify.prisma, ownerId, userId, 'listening.category') : false,
      ]);
      // Retirer la catégorie retire aussi le titre : on ne garde pas le plus riche des deux partages
      // quand on vient de couper le moindre.
      const withdrawn = [
        ...shares.filter((share) => requested[share] === false),
        ...(listeningCategoryShared === false ? (['listeningTitleShared'] as const) : []),
      ];
      const categoryWithdrawn = categoryCut;
      const cutsListening = categoryWithdrawn || (withdrawn.includes('listeningTitleShared') && current?.listeningTitleShared === true);
      const ecoute = { prisma: fastify.prisma, io: relationIoOf(fastify), report: (error: unknown) => logError(fastify.log, 'Now playing not refreshed after settings:', error) };
      const ecouteAvant = cutsListening ? await captureNowPlayingBefore(ecoute, { userA: ownerId, userB: userId }) : new Map();
      const data = {
        ...shareGrantOf(granted, now),
        ...ritualShareWithdrawalOf(current, withdrawn, now),
        ...(categoryWithdrawn ? { listeningCategoryShared: false, listeningCategoryWithdrawnAt: now } : {}),
        ...(granting && close ? { listeningCategoryShared: true, listeningCategoryWithdrawnAt: null } : {}),
        ...(bringBlocked === false ? { bringBlockedAt: null } : {}),
        ...(talkieBlocked === false ? { talkieBlockedAt: null } : {}),
        ...(togetherBlocked === false ? { togetherBlockedAt: null } : {}),
        ...(bloodLocationMuted === false ? { bloodLocationMutedAt: null } : {}),
        ...(bringBlocked === true && linked ? { bringBlockedAt: now } : {}),
        ...(talkieBlocked === true && linked ? { talkieBlockedAt: now } : {}),
        ...(togetherBlocked === true && linked ? { togetherBlockedAt: now } : {}),
        ...(bloodLocationMuted === true && linked ? { bloodLocationMutedAt: now } : {}),
        ...(newsNotify !== undefined && linked ? { newsNotify } : {}),
        ...(minorRevokesBundle ? { bloodBundleAcceptedAt: null, bloodBundleVersion: null } : {}),
      };

      // UNE écriture : le retrait (qui n'exige aucun lien), les blocages et l'accord partent ensemble.
      if ((blocking && linked) || (categoryNeedsRow && linked) || (granting && close) || teamGrant) {
        await fastify.prisma.relationFeatureSetting.upsert({
          where: { ownerId_otherId: { ownerId, otherId: userId } },
          create: { ownerId, otherId: userId, ...data },
          update: data,
        });
        if (bringBlocked === true) {
          await stopBringsOnBlock(bringDepsOf(fastify, bringQuotaOf(fastify)), { blockerId: ownerId, blockedId: userId, scope: 'bring' })
            .catch((error: unknown) => logError(fastify.log, 'Bring not stopped after Bring block:', error));
        }
        if (talkieBlocked === true) {
          await Promise.resolve().then(() => cutTalkiesOnBlock(talkieCutDepsOf(), { blockerId: ownerId, blockedId: userId, scope: 'talkie' }))
            .catch((error: unknown) => logError(fastify.log, 'Talkie not cut after talkie block:', error));
        }
      } else if (Object.keys(data).length > 0) {
        await fastify.prisma.relationFeatureSetting.updateMany({ where: { ownerId, otherId: userId }, data });
      }
      // #20542 — retirer la proximité à quelqu'un efface chez lui les alertes « tout près » qui me nomment —
      // dès l'écriture, même si la réponse dit ensuite 404 (blocage sans lien). Strict : une panne répond
      // en erreur, et le rejeu (qui redemande le retrait) efface ce qui restait.
      if (requested.proximityShared === false) {
        await bloodProximityRetractorOf(fastify.prisma)({ kind: 'at', ownerId, readerId: userId });
      }
      // #20697 — couper la réception de sa position retire chez moi les alertes « tout près » qui le nomment.
      if (bloodLocationMuted === true) await bloodProximityRetractorOf(fastify.prisma)({ kind: 'at', ownerId: userId, readerId: ownerId });
      // #13934 — un accord fait remonter l'écoute en cours chez l'autre ; un retrait l'efface chez qui la voyait.
      if ((granting && close) || teamGrant || cutsListening) await refreshNowPlayingAfter(ecoute, { userA: ownerId, userB: userId, before: ecouteAvant });
      if ((blocking && !linked) || (granting && !close)) return sendNotFound(reply, 'Personne introuvable');
      // #18738 — un consentement de POSITION changé re-juge la dernière position d'une alerte d'inactivité
      // en cours ; un autre réglage n'y touche pas (ni ré-émission, ni consultation notée au journal).
      if (shares.some((share) => share === 'locationShared' || share === 'locationHistoryShared')) await refreshInactivityServedAfter({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Inactivity not refreshed after relation settings:', error) }, ownerId);
      // #18752 — la distance d'un Sang suit sa position : un partage de position ou une coupure de réception rejoue la paire.
      if (bloodLocationMuted !== undefined || shares.some((share) => share === 'locationShared' || share === 'locationHistoryShared')) {
        await refreshBloodDistanceBetweenOf({ prisma: fastify.prisma, io: relationIoOf(fastify), report: (error) => logError(fastify.log, 'Blood distance not refreshed after relation settings:', error) }, { userA: ownerId, userB: userId });
      }
      // #23174 — un retrait de la position efface, au geste, la dernière position connue que l'autre gardait de moi.
      if (requested.locationShared === false) await settleKnownPositionsAfter({ prisma: fastify.prisma, report: (error) => logError(fastify.log, 'Known location not settled after relation settings:', error) }, { userA: ownerId, userB: userId });

      const served = await serve(fastify.prisma, ownerId, userId);
      // #19397 — mes autres appareils relisent ; l'autre n'en sait rien.
      emitRelationSettingsChanged(relationIoOf(fastify), { actorId: ownerId, otherId: userId, scope: 'person', at: now });
      return sendSuccess(reply, served);
    } catch (error) {
      logError(fastify.log, 'Update relation settings error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    }
  });
}
