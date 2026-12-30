import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { apiPath } from '@meeshy/shared/api/prefix';
import { z } from 'zod';
import { UserRoleEnum, UserAuditAction, type AuditChange } from '@meeshy/shared/types';
import { updateUserProfileValidationSchema } from '@meeshy/shared/types/validation/admin-user';
import type { UserManagementService } from '../../services/admin/user-management.service';
import type { UserAuditService } from '../../services/admin/user-audit.service';
import { sanitizationService } from '../../services/admin/user-sanitization.service';
import { permissionsService } from '../../services/admin/permissions.service';
import { requireHierarchy } from '../../middleware/authorize';
import { requireUserModifyAccess } from '../../middleware/admin-user-auth.middleware';
import { UnifiedAuthContext, UnifiedAuthRequest, authUserCacheKey } from '../../middleware/auth';
import { getCacheStore } from '../../services/CacheStore';
import { sendSuccess, sendNotFound, sendForbidden, sendBadRequest, sendInternalError, sendError } from '../../utils/response';
import { dateDeRetrait, depreciee } from '../../utils/deprecation';
import { evaluerLoiDesChamps, champsDeLaFamille } from './user-field-law';
import { OWN_CONTACT_FIELDS, refusedOnOwnAccount } from './own-account-law';
import { logError } from '../../utils/logger.js';
import { replyIdentifierTaken } from '../../services/admin/admin-identifier-taken';
import { AccountRemovedError, replyAccountRemoved } from '../../services/admin/admin-account-removed';
import { replyEmailDomainRefused } from '../../services/auth/email-domain-guard';
import { replyPhoneCheckUnavailable } from '../../services/auth/phone-check-unavailable';
import { refreshParticipantNameSnapshots, type AccountNameFields } from '../../services/participantNameSnapshots';
import { evictFromAdminRooms, isAdminRank } from '../../socketio/evictFromAdminRooms';
import { announcePlatformRoleCapabilities } from '../../services/conversations/obsoleteCapability';
import { changedNameViolations, sendLengthFloorRefusal, sendZodRefusal } from '../../utils/identity-name-floor';
import { visibleNameText } from '@meeshy/shared/utils/visible-name-length';

const NAME_FIELDS = ['displayName', 'firstName', 'lastName', 'username'] as const;

/**
 * Les écritures d'un compte administré, gouvernées par la loi de leur CHAMP (#4154).
 *
 * ## Ce que ce fichier remplace
 *
 * Dix routes qui posaient chacune SA garde, et trois familles de champs
 * réparties sur trois adresses (`PATCH /:id`, `/:id/role`, `/:id/status`) dont
 * la loi était celle de la ROUTE — si bien qu'un champ ajouté à l'une héritait
 * de la loi de sa route, jamais de la sienne.
 *
 * Ici, quatre adresses — profil+rôle+statut fusionnés, sécurité, vérifications,
 * consentements — et **aucune ne décide** : elles présentent leurs champs à
 * {@link evaluerLoiDesChamps}, qui applique la carte `LOI_PAR_CHAMP`. Un champ
 * sans loi est REFUSÉ, jamais écrit sous une loi par défaut.
 *
 * ## Deux questions, deux mécanismes
 *
 * - « ce RÔLE a-t-il le droit d'écrire ce CHAMP ? » → la carte des champs.
 * - « a-t-il le RANG pour agir sur CETTE cible ? » → `requireHierarchy()`,
 *   posé en `preHandler` sur les quatre routes **sans exception à énumérer**.
 *   C'est l'absence d'exception qui ferme la classe : #4144 avait corrigé les
 *   trois cas connus (`unlock`, `enable-2fa`, `disable-2fa`), ce qui laissait
 *   la onzième écriture à écrire sans garde.
 *
 * Le rôle porte une TROISIÈME question, que lui seul pose : le rang du rôle
 * VISÉ (`canChangeRole`) — sans elle, un ADMIN promeut un USER en BIGBOSS.
 *
 * ## Pourquoi les handlers prennent leur corps en PARAMÈTRE
 *
 * Les adresses historiques restent servies (les consoles déjà installées les
 * appellent), et elles sont de VRAIS alias : elles TRADUISENT leur corps
 * d'époque vers le vocabulaire des champs et passent par la même loi. Un alias
 * qui rejouerait le handler porterait une seconde loi — le défaut même que
 * cette issue ferme.
 */

/**
 * Le sursis des neuf adresses HISTORIQUES (#4274).
 *
 * `depuis` est la date de fermeture de #4154 — le jour où les quatre adresses
 * de la loi sont devenues les seules à porter le geste. Aucune ne porte de
 * `retraitLe` : la règle de retrait du dépôt est un COMPTEUR d'accès à zéro sur
 * deux versions publiées (#4275), pas une revue des consoles installées. Tant
 * que ce compteur n'existe pas, une date de `Sunset` serait inventée — et une
 * console qui la croirait cesserait d'appeler une adresse encore servie, ou
 * continuerait d'appeler une adresse déjà morte.
 *
 * Le successeur est nommé PAR FAMILLE de champs, pas par route : c'est
 * l'information dont une console a besoin pour migrer, et c'est exactement la
 * traduction que l'alias applique déjà en corps.
 */
const DEPUIS = '2026-08-29';

/**
 * Le successeur porte l'id RÉSOLU, jamais le gabarit `:userId` : un `Link`
 * que le client ne peut pas suivre tel quel n'indique aucune migration.
 */
const versLaFicheDe = (suffixe: string) => (request: FastifyRequest): string =>
  `${apiPath('/admin/users')}/${encodeURIComponent((request.params as { userId: string }).userId)}${suffixe}`;

const ANNONCE = {
  compte: { depuis: DEPUIS, successeur: versLaFicheDe(''), retraitLe: dateDeRetrait(DEPUIS) },
  securite: { depuis: DEPUIS, successeur: versLaFicheDe('/security'), retraitLe: dateDeRetrait(DEPUIS) },
  verifications: { depuis: DEPUIS, successeur: versLaFicheDe('/verifications'), retraitLe: dateDeRetrait(DEPUIS) },
  consentements: { depuis: DEPUIS, successeur: versLaFicheDe('/consents'), retraitLe: dateDeRetrait(DEPUIS) },
} as const;

type Deps = {
  userManagementService: UserManagementService;
  userAuditService: UserAuditService;
  /**
   * #10459 point 1 — un compte qui perd le rang d'administration perd ses rooms
   * d'administration dans le même geste. Absente ⇒ `evictFromAdminRooms` sur le
   * serveur socket, résolu à l'appel (le manager n'existe pas encore à l'enregistrement).
   */
  evictFromAdminRooms?: (userId: string) => Promise<unknown>;
  /**
   * #16137 — le rôle de plateforme entre dans `canMakeObsolete` : la cible
   * reçoit ses capacités recalculées. Absente ⇒ `announcePlatformRoleCapabilities`
   * sur le serveur socket, résolu à l'appel.
   */
  announcePlatformRole?: (change: PlatformRoleChange) => Promise<void>;
};

type PlatformRoleChange = { userId: string; previousRole: string; newRole: string; updatedBy: string };

type Corps = Record<string, unknown>;

/**
 * Ce qu'une adresse HISTORIQUE doit rendre, à l'identique de son époque.
 *
 * Un alias existe pour qu'une console déjà installée continue de fonctionner ;
 * une console qui lit `data.message` ou affiche `message` casse si l'alias
 * rend autre chose. La traduction porte donc sur les DEUX sens — le corps reçu
 * ET la réponse servie —, sinon ce n'est pas un alias mais une route voisine.
 */
type Rendu = (contexte: { servi: unknown; corps: Corps }) => { data: unknown; message: string };

function acteurDe(request: FastifyRequest): { id: string; role: UserRoleEnum } {
  const ctx = (request as UnifiedAuthRequest).authContext as UnifiedAuthContext;
  return {
    id: ctx.registeredUser!.id,
    role: ctx.registeredUser!.role as UserRoleEnum,
  };
}

function motifDe(corps: Corps): string | undefined {
  const brut = corps.reason;
  return typeof brut === 'string' && brut.trim().length > 0 ? brut.trim() : undefined;
}

/**
 * Les champs PRÉSENTÉS par l'appelant, `reason` exclu — c'est un méta-champ.
 *
 * Une valeur `undefined` ne compte pas : en JSON elle n'existe pas, et les
 * alias historiques la produisent en traduisant un corps d'époque qui ne
 * portait pas le champ. La compter ferait « écrire » un champ que personne n'a
 * envoyé — donc passer une loi pour rien, et rendre 200 sans rien faire.
 */
function champsPresentes(corps: Corps): string[] {
  return Object.keys(corps).filter((c) => c !== 'reason' && corps[c] !== undefined);
}

function corpsDe(request: FastifyRequest): Corps {
  const brut = request.body;
  return brut && typeof brut === 'object' ? (brut as Corps) : {};
}

/**
 * Rend le refus au bon code : un champ INCONNU est une requête malformée
 * (400), un champ connu refusé est une question d'autorisation (403). Les
 * confondre ferait lire « tu n'as pas le droit » à qui a fait une faute de
 * frappe, et l'inverse.
 */
function refuserSelonLaLoi(
  reply: FastifyReply,
  role: UserRoleEnum,
  champs: readonly string[],
  motif: string | undefined
): boolean {
  const refus = evaluerLoiDesChamps({ role, champs, motif });
  if (!refus) return false;

  if (refus.cause === 'inconnu' || refus.cause === 'motif') {
    sendBadRequest(reply, refus.message);
    return true;
  }
  sendForbidden(reply, refus.message, { message: refus.message });
  return true;
}

const roleSchema = z.object({ role: z.string().min(1) });
const consentSchema = z.object({
  voiceProfile: z.boolean().optional(),
  voiceData: z.boolean().optional(),
  dataProcessing: z.boolean().optional(),
  voiceCloning: z.boolean().optional(),
  // Facultatif pour le rang souverain (le seul qui écrit un consentement, spec
  // 2026-10-04 § 4) ; validé s'il est écrit — un blanc est un motif absent.
  reason: z.union([z.string().trim().length(0), z.string().min(10)]).optional(),
});
const securitySchema = z.object({
  unlock: z.literal(true).optional(),
  twoFactorEnabled: z.boolean().optional(),
  reason: z.string().optional(),
});
const verificationsSchema = z.object({
  emailVerified: z.boolean().optional(),
  phoneVerified: z.boolean().optional(),
  ageVerified: z.boolean().optional(),
  reason: z.string().optional(),
});

const CONSENTEMENTS = {
  voiceProfile: 'voiceProfileConsentAt',
  voiceData: 'voiceDataConsentAt',
  dataProcessing: 'dataProcessingConsentAt',
  voiceCloning: 'voiceCloningEnabledAt',
} as const;

function servir(
  reply: FastifyReply,
  role: UserRoleEnum,
  servi: unknown,
  corps: Corps,
  rendu: Rendu | undefined,
  messageParDefaut: string
): void {
  const sanitise = sanitizationService.sanitizeUser(servi as never, role, { withAdminMetadata: true });
  if (!rendu) {
    sendSuccess(reply, sanitise, { message: messageParDefaut });
    return;
  }
  const legacy = rendu({ servi: sanitise, corps });
  sendSuccess(reply, legacy.data, { message: legacy.message });
}

async function oublierLeCache(userId: string): Promise<void> {
  try {
    await getCacheStore().del(authUserCacheKey(userId));
  } catch {
    /* best-effort : le rôle servi par le cache expire de lui-même */
  }
}

function rendreErreur(
  fastify: FastifyInstance,
  reply: FastifyReply,
  error: unknown,
  message: string
): void {
  if (error instanceof z.ZodError) {
    sendZodRefusal(reply, 'Invalid input data', error);
    return;
  }
  if (replyIdentifierTaken(reply, error)) return;
  if (replyAccountRemoved(reply, error)) return;
  if (replyEmailDomainRefused(reply, error)) return;
  if (replyPhoneCheckUnavailable(reply, error)) return;
  logError(fastify.log, message, error);
  sendInternalError(reply, 'Internal server error', { message });
}

export function registerUserWriteRoutes(fastify: FastifyInstance, deps: Deps): void {
  const { userManagementService, userAuditService } = deps;
  const evictDemoted =
    deps.evictFromAdminRooms ??
    ((userId: string) =>
      evictFromAdminRooms({
        io: fastify.socketIOHandler?.getManager?.()?.getIO(),
        userId,
        onError: (err) => logError(fastify.log, `[ADMIN_USER_ROLE] admin room eviction failed (userId=${userId})`, err),
      }));
  const announcePlatformRole =
    deps.announcePlatformRole ??
    (async (change: PlatformRoleChange) => {
      const io = fastify.socketIOHandler?.getManager?.()?.getIO();
      if (!io) return;
      await announcePlatformRoleCapabilities(fastify.prisma, {
        io,
        ...change,
        onError: (err) => logError(fastify.log, `[ADMIN_USER_ROLE] capabilities refresh failed (userId=${change.userId})`, err),
      });
    });

  /**
   * La fiche RELUE après le geste : `prisma.user.update` rend la ligne nue,
   * sans `_count` — que la fiche du web lit dans la réponse de chaque geste.
   * Relire par `getUserById` sert la même forme que `GET /admin/users/:id`.
   */
  async function relire(userId: string, ecrit: unknown): Promise<unknown> {
    return (await userManagementService.getUserById(userId)) ?? ecrit;
  }

  /** La garde commune : la porte, puis le RANG. La loi du champ suit, en corps. */
  const gardes = [fastify.authenticate, requireUserModifyAccess, requireHierarchy({ param: 'userId' })];

  async function tracer(
    request: FastifyRequest,
    entree: {
      cible: string;
      action: UserAuditAction;
      changes: Record<string, AuditChange>;
      motif?: string;
    }
  ): Promise<void> {
    const moi = acteurDe(request);
    await userAuditService.createAuditLog({
      userId: entree.cible,
      adminId: moi.id,
      action: entree.action,
      entityId: entree.cible,
      changes: entree.changes,
      metadata: entree.motif ? { reason: entree.motif } : null,
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'],
    });
  }

  /** La montée d'un handler : la loi des champs, la cible, puis la loi de son propre compte. */
  async function admettre(
    request: FastifyRequest,
    reply: FastifyReply,
    corps: Corps
  ): Promise<{ moi: { id: string; role: UserRoleEnum }; motif?: string; cible: Awaited<ReturnType<UserManagementService['getUserById']>> } | null> {
    const moi = acteurDe(request);
    const motif = motifDe(corps);
    const champs = champsPresentes(corps);

    if (champs.length === 0) {
      sendBadRequest(reply, 'Aucun champ à écrire');
      return null;
    }
    if (refuserSelonLaLoi(reply, moi.role, champs, motif)) return null;

    const cible = await userManagementService.getUserById((request.params as { userId: string }).userId);
    if (!cible) {
      sendNotFound(reply, 'User not found', { message: 'The requested user does not exist' });
      return null;
    }
    if (await refusedOnOwnAccount(reply, fastify.prisma, { actorId: moi.id, accountId: cible.id, written: corps })) return null;
    return { moi, motif, cible };
  }

  /**
   * Profil, rôle et statut — UNE écriture, une loi par champ.
   *
   * Le refus est GLOBAL : on n'écrit pas la moitié autorisée d'un lot dont
   * l'autre moitié est refusée. Un lot à moitié appliqué est plus difficile à
   * défaire qu'un lot refusé.
   */
  /**
   * Un renommage par l'administration se propage comme celui du porteur
   * (#8890) : la copie du nom dans chaque conversation, puis le groupe des
   * quatre composants vers les co-participants (`UserUpdatedEventData`).
   * Best-effort — le nom est déjà écrit et tracé.
   */
  async function propagerLeNom(userId: string, servi: AccountNameFields): Promise<void> {
    const changes = {
      displayName: servi.displayName,
      firstName: servi.firstName,
      lastName: servi.lastName,
      username: servi.username,
    };
    await refreshParticipantNameSnapshots(fastify.prisma, userId, changes)
      .catch((err: unknown) => logError(fastify.log, '[ADMIN_USER_RENAME] participant name refresh failed', err));
    fastify.notificationService?.emitUserUpdated({ userId, changes })
      .catch((err: unknown) => logError(fastify.log, '[ADMIN_USER_RENAME] emitUserUpdated failed', err));
  }

  async function ecrireCompte(request: FastifyRequest, reply: FastifyReply, corps: Corps, rendu?: Rendu): Promise<void> {
    try {
      const admis = await admettre(request, reply, corps);
      if (!admis) return;
      const { moi, motif, cible } = admis;
      const userId = (request.params as { userId: string }).userId;

      const surSonCompte = moi.id === cible!.id;
      const champsProfil = champsDeLaFamille('profil').filter((c) => c in corps && !(surSonCompte && OWN_CONTACT_FIELDS.has(c)));
      const veutStatut = 'isActive' in corps;
      // Avant toute écriture du lot : un refus ne laisse pas la moitié d'une fiche écrite.
      if (corps.isActive === true && cible!.deletedAt) throw new AccountRemovedError();

      // La TROISIÈME question du rôle : le rang VISÉ. Posée avant toute
      // écriture, comme les deux autres.
      let nouveauRole: UserRoleEnum | undefined;
      if ('role' in corps) {
        nouveauRole = roleSchema.parse({ role: corps.role }).role as UserRoleEnum;
        if (!permissionsService.canChangeRole(moi.role, cible!.role as UserRoleEnum, nouveauRole)) {
          sendForbidden(reply, 'Insufficient permissions to change user role', { message: 'Access denied' });
          return;
        }
      }

      let servi = cible!;

      if (champsProfil.length > 0) {
        const profil = updateUserProfileValidationSchema.parse(
          Object.fromEntries(champsProfil.map((c) => [c, corps[c]]))
        );
        // La console renvoie la fiche ENTIÈRE : un nom hérité (« A ») renvoyé
        // tel quel passe, un nom CHANGÉ tient la borne (#13825). Ce site écrit
        // la valeur telle quelle ; la comparaison se fait sur le texte visible.
        const nomsTropCourts = changedNameViolations({
          incoming: { firstName: profil.firstName, lastName: profil.lastName, displayName: profil.displayName },
          stored: cible,
          normalize: (_champ, valeur) => visibleNameText(valeur),
        });
        if (nomsTropCourts.length > 0) {
          sendLengthFloorRefusal(reply, 'Invalid input data', nomsTropCourts);
          return;
        }
        const changes: Record<string, AuditChange> = {};
        for (const champ of champsProfil) {
          const avant = (cible as unknown as Record<string, unknown>)[champ];
          const apres = (profil as Record<string, unknown>)[champ];
          if (avant !== apres) changes[champ] = { before: avant, after: apres };
        }
        servi = await userManagementService.updateUser(userId, profil);
        await tracer(request, { cible: userId, action: UserAuditAction.UPDATE_PROFILE, changes, motif });
        if (NAME_FIELDS.some((champ) => champ in profil)) await propagerLeNom(userId, servi);
      }

      if (nouveauRole) {
        const avant = cible!.role;
        servi = await userManagementService.updateRole(userId, { role: nouveauRole });
        await oublierLeCache(userId);
        // Le rang perdu sort des rooms d'administration AVANT la trace (#10459 point 1) :
        // un socket ne revérifie son rang qu'à l'abonnement.
        if (!isAdminRank(nouveauRole)) await evictDemoted(userId);
        if (avant !== nouveauRole) {
          announcePlatformRole({ userId, previousRole: avant, newRole: nouveauRole, updatedBy: moi.id })
            .catch((err: unknown) => logError(fastify.log, `[ADMIN_USER_ROLE] capabilities refresh failed (userId=${userId})`, err));
        }
        await tracer(request, {
          cible: userId,
          action: UserAuditAction.UPDATE_ROLE,
          changes: { role: { before: avant, after: nouveauRole } },
          motif,
        });
      }

      if (veutStatut) {
        const isActive = z.boolean().parse(corps.isActive);
        const avant = cible!.isActive;
        servi = await userManagementService.updateStatus(userId, { isActive });
        await oublierLeCache(userId);
        await tracer(request, {
          cible: userId,
          action: isActive ? UserAuditAction.ACTIVATE_USER : UserAuditAction.DEACTIVATE_USER,
          changes: { isActive: { before: avant, after: isActive } },
          motif,
        });
      }

      servir(reply, moi.role, await relire(userId, servi), corps, rendu, 'User updated successfully');
    } catch (error) {
      rendreErreur(fastify, reply, error, 'Failed to update user');
    }
  }

  /**
   * Déverrouillage et double authentification.
   *
   * Le désarmement de la 2FA d'un compte que l'on ne surclasse pas est le
   * maillon d'une escalade complète (désarmer, puis réinitialiser le mot de
   * passe) : sa garde de hiérarchie n'est pas une politesse.
   */
  async function ecrireSecurite(request: FastifyRequest, reply: FastifyReply, corps: Corps, rendu?: Rendu): Promise<void> {
    try {
      const admis = await admettre(request, reply, corps);
      if (!admis) return;
      const { moi, motif, cible } = admis;
      const userId = (request.params as { userId: string }).userId;
      const valide = securitySchema.parse(corps);

      // ARMER un second facteur jamais appairé enfermerait le membre dehors
      // (#8289) : la connexion exige alors un code TOTP que `TwoFactorService`
      // ne peut vérifier sans secret. Refusé AVANT toute écriture du lot.
      // `getUserById` lit la LIGNE entière (sans `select`) : le secret y est,
      // même si `FullUser` — la forme servie — ne le déclare pas, à dessein.
      const secret = (cible as unknown as { twoFactorSecret?: string | null }).twoFactorSecret;
      if (valide.twoFactorEnabled === true && !cible!.twoFactorEnabledAt && !secret) {
        sendError(reply, 409, 'The member has not paired an authenticator app', { code: 'TWO_FACTOR_NOT_ENROLLED' });
        return;
      }

      let servi = cible!;

      if (valide.unlock) {
        servi = await userManagementService.unlockAccount(userId);
        await tracer(request, {
          cible: userId,
          action: UserAuditAction.UNLOCK_ACCOUNT,
          changes: { unlock: { before: cible!.lockedUntil ?? null, after: null } },
          motif,
        });
      }

      if (valide.twoFactorEnabled !== undefined) {
        const avant = cible!.twoFactorEnabledAt ?? null;
        servi = valide.twoFactorEnabled
          ? await userManagementService.enable2FA(userId)
          : await userManagementService.disable2FA(userId);
        await tracer(request, {
          cible: userId,
          action: valide.twoFactorEnabled ? UserAuditAction.ENABLE_2FA : UserAuditAction.DISABLE_2FA,
          changes: { twoFactorEnabled: { before: avant !== null, after: valide.twoFactorEnabled } },
          motif,
        });
      }

      servir(reply, moi.role, await relire(userId, servi), corps, rendu, 'Security settings updated');
    } catch (error) {
      rendreErreur(fastify, reply, error, 'Failed to update security settings');
    }
  }

  /** E-mail, téléphone, âge — les trois preuves qu'un administrateur peut poser. */
  async function ecrireVerifications(request: FastifyRequest, reply: FastifyReply, corps: Corps, rendu?: Rendu): Promise<void> {
    try {
      const admis = await admettre(request, reply, corps);
      if (!admis) return;
      const { moi, motif, cible } = admis;
      const userId = (request.params as { userId: string }).userId;
      const valide = verificationsSchema.parse(corps);

      let servi = cible!;

      if (valide.emailVerified !== undefined) {
        servi = await userManagementService.verifyEmail(userId, valide.emailVerified);
        await tracer(request, {
          cible: userId,
          action: UserAuditAction.VERIFY_EMAIL,
          changes: { emailVerified: { before: cible!.emailVerifiedAt !== null, after: valide.emailVerified } },
          motif,
        });
      }

      if (valide.phoneVerified !== undefined) {
        servi = await userManagementService.verifyPhone(userId, valide.phoneVerified);
        await tracer(request, {
          cible: userId,
          action: UserAuditAction.VERIFY_PHONE,
          changes: { phoneVerified: { before: cible!.phoneVerifiedAt !== null, after: valide.phoneVerified } },
          motif,
        });
      }

      if (valide.ageVerified !== undefined) {
        servi = await userManagementService.verifyAge(userId, valide.ageVerified);
        await tracer(request, {
          cible: userId,
          action: UserAuditAction.VERIFY_AGE,
          changes: { ageVerified: { before: null, after: valide.ageVerified } },
          motif,
        });
      }

      servir(reply, moi.role, await relire(userId, servi), corps, rendu, 'Verifications updated');
    } catch (error) {
      rendreErreur(fastify, reply, error, 'Failed to update verifications');
    }
  }

  /**
   * La preuve légale d'un consentement — rang SOUVERAIN (S6) et motif écrit.
   *
   * Poser au nom d'autrui qu'il a consenti à l'usage de sa VOIX fabrique une
   * pièce que rien ne distingue d'un consentement donné. C'était, avant cette
   * issue, un `POST` ouvert à tout ADMIN, sans motif, journalisé en
   * « UPDATE_PROFILE » — la ligne d'audit ne disait donc même pas quel geste
   * avait eu lieu. Le rang et le motif viennent de la carte des champs ; cette
   * fonction ne les répète pas.
   */
  async function ecrireConsentements(request: FastifyRequest, reply: FastifyReply, corps: Corps, rendu?: Rendu): Promise<void> {
    try {
      const admis = await admettre(request, reply, corps);
      if (!admis) return;
      const { moi, motif, cible } = admis;
      const userId = (request.params as { userId: string }).userId;
      const valide = consentSchema.parse(corps);

      let servi = cible!;
      const changes: Record<string, AuditChange> = {};

      for (const consentement of Object.keys(CONSENTEMENTS) as Array<keyof typeof CONSENTEMENTS>) {
        const voulu = valide[consentement];
        if (voulu === undefined) continue;
        changes[consentement] = {
          before: (cible as unknown as Record<string, unknown>)[CONSENTEMENTS[consentement]] ?? null,
          after: voulu,
        };
        servi = await userManagementService.toggleVoiceConsent(userId, consentement, voulu);
      }

      await tracer(request, {
        cible: userId,
        action: UserAuditAction.UPDATE_CONSENT,
        changes,
        motif,
      });

      servir(reply, moi.role, await relire(userId, servi), corps, rendu, 'Consents updated');
    } catch (error) {
      rendreErreur(fastify, reply, error, 'Failed to update consents');
    }
  }

  // — Les quatre adresses de la loi —

  fastify.patch('/admin/users/:userId', { preHandler: gardes }, (request, reply) =>
    ecrireCompte(request, reply, corpsDe(request))
  );
  fastify.patch('/admin/users/:userId/security', { preHandler: gardes }, (request, reply) =>
    ecrireSecurite(request, reply, corpsDe(request))
  );
  fastify.patch('/admin/users/:userId/verifications', { preHandler: gardes }, (request, reply) =>
    ecrireVerifications(request, reply, corpsDe(request))
  );
  fastify.patch('/admin/users/:userId/consents', { preHandler: gardes }, (request, reply) =>
    ecrireConsentements(request, reply, corpsDe(request))
  );

  // — Les adresses HISTORIQUES, traduites vers les mêmes champs —
  //
  // Elles restent servies pour les consoles déjà installées. Chacune n'est
  // qu'une TRADUCTION de son corps d'époque : aucune ne porte de garde propre,
  // donc aucune ne peut diverger de la loi.
  //
  // Chacune ANNONCE son sursis (#4274), en `onRequest` — donc AVANT `gardes`.
  // Une console dont le jeton a expiré, ou dont le rang est refusé, reçoit son
  // 401/403 ET apprend par quoi migrer : posée dans le chemin de succès,
  // l'annonce n'aurait jamais atteint l'appelant qui doit migrer le plus vite.

  const messageSeul = (message: string): Rendu => () => ({ data: { message }, message });

  // ALIAS de `PATCH /admin/users/:userId` (#4154) — le champ `role`.
  fastify.patch('/admin/users/:userId/role', { onRequest: depreciee(ANNONCE.compte), preHandler: gardes }, (request, reply) => {
    const corps = corpsDe(request);
    return ecrireCompte(request, reply, { role: corps.role, reason: corps.reason }, ({ servi, corps: c }) => ({
      data: servi,
      message: `User role updated to ${String(c.role)}`,
    }));
  });

  // ALIAS de `PATCH /admin/users/:userId` (#4154) — le champ `isActive`.
  fastify.patch('/admin/users/:userId/status', { onRequest: depreciee(ANNONCE.compte), preHandler: gardes }, (request, reply) => {
    const corps = corpsDe(request);
    return ecrireCompte(request, reply, { isActive: corps.isActive, reason: corps.reason }, ({ servi, corps: c }) => ({
      data: servi,
      message: c.isActive ? 'User activated' : 'User deactivated',
    }));
  });

  // ALIAS de `PATCH /admin/users/:userId/security` (#4154) — le champ `unlock`.
  fastify.post('/admin/users/:userId/unlock', { onRequest: depreciee(ANNONCE.securite), preHandler: gardes }, (request, reply) =>
    ecrireSecurite(
      request,
      reply,
      { unlock: true, reason: corpsDe(request).reason },
      messageSeul('Account unlocked successfully')
    )
  );

  // ALIAS de `PATCH /admin/users/:userId/security` (#4154) — `twoFactorEnabled: true`.
  fastify.post('/admin/users/:userId/enable-2fa', { onRequest: depreciee(ANNONCE.securite), preHandler: gardes }, (request, reply) =>
    ecrireSecurite(
      request,
      reply,
      { twoFactorEnabled: true, reason: corpsDe(request).reason },
      messageSeul('2FA enabled successfully')
    )
  );

  // ALIAS de `PATCH /admin/users/:userId/security` (#4154) — `twoFactorEnabled: false`.
  fastify.post('/admin/users/:userId/disable-2fa', { onRequest: depreciee(ANNONCE.securite), preHandler: gardes }, (request, reply) =>
    ecrireSecurite(
      request,
      reply,
      { twoFactorEnabled: false, reason: corpsDe(request).reason },
      messageSeul('2FA disabled successfully')
    )
  );

  // ALIAS de `PATCH /admin/users/:userId/verifications` (#4154) — `emailVerified`.
  fastify.post('/admin/users/:userId/verify-email', { onRequest: depreciee(ANNONCE.verifications), preHandler: gardes }, (request, reply) => {
    const corps = corpsDe(request);
    return ecrireVerifications(
      request,
      reply,
      { emailVerified: corps.verified, reason: corps.reason },
      ({ servi, corps: c }) => ({ data: servi, message: c.emailVerified ? 'Email verified' : 'Email unverified' })
    );
  });

  // ALIAS de `PATCH /admin/users/:userId/verifications` (#4154) — `phoneVerified`.
  fastify.post('/admin/users/:userId/verify-phone', { onRequest: depreciee(ANNONCE.verifications), preHandler: gardes }, (request, reply) => {
    const corps = corpsDe(request);
    return ecrireVerifications(
      request,
      reply,
      { phoneVerified: corps.verified, reason: corps.reason },
      ({ servi, corps: c }) => ({ data: servi, message: c.phoneVerified ? 'Phone verified' : 'Phone unverified' })
    );
  });

  // ALIAS de `PATCH /admin/users/:userId/verifications` (#4154) — `ageVerified`.
  fastify.post('/admin/users/:userId/verify-age', { onRequest: depreciee(ANNONCE.verifications), preHandler: gardes }, (request, reply) => {
    const corps = corpsDe(request);
    return ecrireVerifications(
      request,
      reply,
      { ageVerified: corps.verified, reason: corps.reason },
      ({ servi, corps: c }) => ({ data: servi, message: c.ageVerified ? 'Age verified' : 'Age unverified' })
    );
  });

  /**
   * L'adresse historique du consentement PASSE par la loi souveraine.
   *
   * C'est le seul alias dont le contrat CHANGE : un ADMIN qui posait ce champ
   * hier reçoit désormais 403, et un appel sans motif reçoit 400. C'est
   * l'intention de #4154 — l'alias existe pour ne pas rendre 404, pas pour
   * conserver une porte que l'issue ferme.
   */
  fastify.post('/admin/users/:userId/voice-consent', { onRequest: depreciee(ANNONCE.consentements), preHandler: gardes }, (request, reply) => {
    const corps = corpsDe(request);
    const type = typeof corps.consentType === 'string' ? corps.consentType : '__inconnu__';
    return ecrireConsentements(
      request,
      reply,
      { [type]: corps.enabled, reason: corps.reason },
      ({ servi }) => ({ data: servi, message: `${type} ${corps.enabled ? 'enabled' : 'disabled'}` })
    );
  });
}
