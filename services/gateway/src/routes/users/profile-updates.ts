/**
 * Mises à jour du profil authentifié : `PATCH /users/me`,
 * `/users/me/avatar`, `/users/me/banner`. Extrait de `profile.ts` (#4284,
 * budget de taille) — la façade de ré-export vit là-bas.
 */
import { bioWrittenFields } from '../../services/profile/bioTranslation';
import { normalizeCityInput } from '@meeshy/shared/utils/profile-city';
import { servedProfileAccentColor } from '@meeshy/shared/utils/profile-accent';
import { announceProfileAccentToPartners } from './profile-accent';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { logError, logWarn } from '../../utils/logger';
import { capitalizeName, normalizeDisplayName } from '../../utils/normalize';
import {
  updateUserProfileSchema,
  updateAvatarSchema,
  updateBannerSchema
} from '@meeshy/shared/utils/validation';
import {
  userSchema,
  updateUserRequestSchema,
  errorResponseSchema,
  validationErrorResponseSchema
} from '@meeshy/shared/types/api-schemas';
import type { AuthenticatedRequest } from './types';
import { formatUserResponse } from '../auth/types';
import { UserRoleEnum } from '@meeshy/shared/types';
import { authUserCacheKey } from '../../middleware/auth';
import { getCacheStore } from '../../services/CacheStore';
import { withMutationVerdict } from '../../utils/withMutationLog';
import { SecuritySanitizer } from '../../utils/sanitize.js';
import { changedNameViolations, sendLengthFloorRefusal, sendZodRefusal, type NameField } from '../../utils/identity-name-floor';
import { sendSuccess, sendInternalError, sendUnauthorized, sendBadRequest } from '../../utils/response';
import { servedUserPermissions } from '../../services/admin/served-permissions';
import {
  AUTO_TRANSLATE_PREFERENCE_SELECT,
  resolveAutoTranslateEnabled,
  writeAutoTranslateEnabled,
} from '../../utils/auto-translate-preference';
import { applyCategoryWriteEffects } from '../me/preferences/preference-registry';
import { calculateProfileCompletionRate } from '../../utils/profile-completion';
import { announceProfileChanged, touchesProfileFiche } from '../../services/notifications/profile-changed';
import { releaseParticipantAvatarSnapshots } from '../../services/participantAvatarSnapshots';
import { identityImageIsCallers, IDENTITY_IMAGE_NOT_OWNED } from '../../services/attachments/identityImageOwnership';
import { refreshParticipantNameSnapshots } from '../../services/participantNameSnapshots';
import { EngagementService } from '../../services/engagement/EngagementService';
import type { EngagementOperationKey } from '@meeshy/shared/types/engagement-operations';
import { announceConversationLanguageChange } from '../../services/message-translation/conversationLanguageChanges';
import {
  announceIfWrittenDespiteFailure,
  announceOwnProfileUpdated,
  announceOwnVoicePublic,
  omitUnchangedSnapshotFields,
  OWN_PROFILE_SELECT,
  ownProfileSnapshotChanged,
} from './own-profile-sync';

/**
 * Le seuil d'une bio qui « compte » (#8959) : le MÊME que l'anneau de
 * complétion (`calculateProfileCompletionRate`, plus de dix caractères), mesuré
 * après `trim` — une bio d'espaces ou d'un seul mot ne complète pas un profil,
 * et ne rapporte donc pas non plus `profile.bio`.
 */
const BIO_MIN_LENGTH = 11;

/**
 * La valeur qu'un nom reçu PREND en base — capitalisation (prénom, nom) ou
 * rognage (nom affiché), puis nettoyage. La MÊME fonction écrit le nom et
 * normalise la valeur stockée avant de juger si le nom a changé (#13825).
 */
function writtenName(field: NameField, value: string): string {
  const shaped = field === 'displayName' ? normalizeDisplayName(value) : capitalizeName(value);
  return SecuritySanitizer.sanitizeText(shaped);
}

type ProfileState = {
  readonly bio: string | null;
  readonly systemLanguage: string | null;
  readonly regionalLanguage: string | null;
};

/**
 * Les jalons de profil (#8959) qu'une écriture de `PATCH /users/me` rend VRAIS,
 * lus sur la ligne ÉCRITE et seulement pour les champs que le corps a touchés :
 * une mise à jour du nom ne recrédite pas une bio posée hier. Chacun paie une
 * fois par compte — le moteur le tient ; ce filtre évite seulement d'appeler
 * pour rien.
 */
function profileMilestonesReached(
  touched: { readonly bio: boolean; readonly languages: boolean },
  user: ProfileState,
): readonly EngagementOperationKey[] {
  const bio = touched.bio && (user.bio ?? '').trim().length >= BIO_MIN_LENGTH;
  const secondLanguage = touched.languages
    && !!user.regionalLanguage
    && user.regionalLanguage !== user.systemLanguage;
  return [
    ...(bio ? ['profile.bio' as const] : []),
    ...(secondLanguage ? ['profile.second_language' as const] : []),
  ];
}

function creditProfileMilestones(
  fastify: FastifyInstance,
  userId: string,
  operations: readonly EngagementOperationKey[],
): void {
  if (operations.length === 0) return;
  const engagement = new EngagementService(fastify.prisma);
  for (const operation of operations) {
    engagement.recordActivity(userId, operation)
      .catch((error: unknown) => logError(fastify.log, `[PROFILE_UPDATE] engagement ${operation} failed`, error));
  }
}

/**
 * La réponse du PATCH est lue par son PROPRIÉTAIRE : elle lui rend sa ville et son réglage
 * (#18862), champs ajoutés qu'un ancien client ignore. `userSchema` reste sans eux, car d'autres
 * routes le servent.
 */
const ownProfileWithCitySchema = {
  ...userSchema,
  properties: {
    ...userSchema.properties,
    city: { type: 'string', nullable: true, description: 'Declared city (owner only)' },
    cityCircle: { type: 'string', nullable: true, description: 'Circle from which the city is readable (null = only the owner)' },
  },
} as const;

/**
 * Update authenticated user profile
 */
export async function updateUserProfile(fastify: FastifyInstance) {
  fastify.patch('/users/me', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Update the authenticated user profile. Allows updating personal information, language preferences, and translation settings. Email and phone number are NOT accepted here (#4184) — use POST /users/me/change-email and /change-phone, which require proof of possession before writing.',
      tags: ['users'],
      summary: 'Update user profile',
      body: updateUserRequestSchema,
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                user: ownProfileWithCitySchema,
                message: { type: 'string', example: 'Profile updated successfully' }
              }
            }
          }
        },
        // Schema partage : l'enveloppe pose `error`, `message` ET `code`
        // (`utils/response.ts`). Les cinq 400 de ce fichier, ecrits a la main,
        // supprimaient `message` et `code` a la serialisation, et declaraient
        // un tableau `details` que l'enveloppe ne pose jamais comme cle — elle
        // l'ETALE a la racine ; son champ tableau s'appelle `violations`.
        400: { description: 'Validation error or duplicate email/phone', ...validationErrorResponseSchema },
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const authContext = (request as AuthenticatedRequest).authContext;

    try {
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;

      /* istanbul ignore next — request.body is always an object in Fastify; defensive null guard */
      fastify.log.info(`[PROFILE_UPDATE] User ${userId} updating profile. Body keys: ${Object.keys(request.body || {}).join(', ')}`);

      const body = updateUserProfileSchema.parse(request.body);

      const updateData: any = {};

      if (body.firstName !== undefined) updateData.firstName = writtenName('firstName', body.firstName);
      if (body.lastName !== undefined) updateData.lastName = writtenName('lastName', body.lastName);
      if (body.displayName !== undefined) updateData.displayName = writtenName('displayName', body.displayName);
      // `email` et `phoneNumber` NE SONT PLUS lisibles sur `body` — retirés du
      // schéma (#4184) précisément pour qu'aucune ligne ne puisse plus les
      // écrire ici. Cette route les acceptait autrefois SANS preuve de
      // possession et les posait directement en base sans jamais remettre
      // `emailVerifiedAt`/`phoneVerifiedAt` à `null` : une session courte
      // suffisait à un attaquant pour prendre le compte en un seul appel.
      // Le bon geste — `POST /users/me/change-email` / `/change-phone`
      // (`contact-change.ts`) — prouve la possession avant d'écrire quoi que
      // ce soit ; ne pas recréer ce raccourci ici.
      if (body.bio !== undefined) {
        updateData.bio = SecuritySanitizer.sanitizeText(body.bio);
        // #19395 : la langue de la bio est détectée à l'écriture ; les traductions de l'ancienne bio sont écartées.
        Object.assign(updateData, bioWrittenFields(updateData.bio));
      }
      // #18862 : la ville DÉCLARÉE (texte brut, vide = effacement) et le cercle qui la lit
      // (`null` = elle seule). Le cercle est une valeur de l'échelle, déjà validée par Zod.
      if (body.city !== undefined) updateData.city = normalizeCityInput(body.city);
      if (body.cityCircle !== undefined) updateData.cityCircle = body.cityCircle;
      // #19201 : la couleur d'accent de la vitrine, déjà canonisée par Zod (liste fermée, `null` = automatique).
      if (body.profileAccentColor !== undefined) updateData.profileAccentColor = body.profileAccentColor;

      // UNE lecture de la ligne avant l'écriture, ouverte seulement quand un
      // champ du corps en a besoin : un NOM (la borne de #13825 ne juge que les
      // noms CHANGÉS, il faut donc la valeur stockée), un des cinq champs du
      // taux de complétion (#3688 — displayName, bio ici ; avatar a sa propre
      // route) ou une LANGUE (#18924 — `profile:updated` ne part que si
      // l'écriture CHANGE l'instantané, comparé à cette ligne). Un corps qui ne
      // touche ni nom, ni bio, ni langue, ni accent n'ouvre aucune requête.
      const touchesName = body.firstName !== undefined || body.lastName !== undefined || body.displayName !== undefined;
      const touchesLanguage =
        body.systemLanguage !== undefined ||
        body.regionalLanguage !== undefined ||
        body.customDestinationLanguage !== undefined;
      const touchesAccent = body.profileAccentColor !== undefined;
      const touchesCompletion = body.displayName !== undefined || body.bio !== undefined;
      const touchesCity = body.city !== undefined || body.cityCircle !== undefined;
      const current = touchesName || touchesLanguage || touchesAccent || touchesCompletion || touchesCity
        ? await fastify.prisma.user.findUnique({
            where: { id: userId },
            select: { ...OWN_PROFILE_SELECT, bio: true, phoneNumber: true, email: true },
          })
        : null;

      // Un compte hérité (« A ») renvoyé tel quel par l'iOS publié passe ; un
      // nom CHANGÉ sous la borne est refusé, rien n'est écrit (#13825).
      const nameViolations = touchesName
        ? changedNameViolations({
            incoming: { firstName: body.firstName, lastName: body.lastName, displayName: body.displayName },
            stored: current,
            normalize: writtenName,
          })
        : [];
      if (nameViolations.length > 0) {
        return sendLengthFloorRefusal(reply, 'Invalid data', nameViolations);
      }

      if (touchesCompletion) {
        if (current) {
          updateData.profileCompletionRate = calculateProfileCompletionRate({
            displayName: updateData.displayName ?? current.displayName,
            avatar: current.avatar,
            bio: updateData.bio ?? current.bio,
            phoneNumber: current.phoneNumber,
            email: current.email,
          });
        }
      }

      if (body.systemLanguage !== undefined) updateData.systemLanguage = body.systemLanguage;
      if (body.regionalLanguage !== undefined) {
        // Chaîne vide = effacement de la langue secondaire → null (le Prisme la
        // traite comme absente). Mirror de customDestinationLanguage.
        updateData.regionalLanguage = body.regionalLanguage === '' ? null : body.regionalLanguage;
      }
      if (body.customDestinationLanguage !== undefined) {
        updateData.customDestinationLanguage = body.customDestinationLanguage === '' ? null : body.customDestinationLanguage;
      }

      // Seuls les champs de l'instantané qui DIFFÈRENT de la ligne lue s'écrivent
      // (#19352). L'iOS publié renvoie prénom, nom et nom affiché inchangés à
      // chaque enregistrement : les écrire écraserait un renommage fait entre
      // la lecture et l'écriture par un autre appareil du compte, et la
      // comparaison « avant / après » de l'annonce ne verrait rien partir.
      // Écrire seulement ce qui change rend la comparaison fidèle à ce que
      // l'écriture a réellement fait.
      const writtenUpdate = omitUnchangedSnapshotFields(updateData, current);

      // Le VERDICT (`replayed`), pas seulement la ligne : `profile:updated`
      // ci-dessous ne part que d'une écriture qui vient d'avoir lieu (règle de
      // `utils/withMutationLog.ts`). Le reste de la suite se REJOUE sur un rejeu,
      // et c'est voulu : les écritures voisines et la propagation aux partenaires
      // sont ce qu'une reprise après un 500 doit refaire — elles convergent,
      // `user:updated` rediffuse un état ABSOLU sans crédit ni notification
      // (suivi #9623), et les crédits de profil se paient une fois par compte.
      let announcedInOp = false;
      const { result: updatedUser, reclaimed } = await withMutationVerdict({
        request,
        fastify,
        userId: userId!,
        kind: 'updateProfile',
        // `converges` — voir `ReplayCost` : rejouer cette op rend le même état.
        replayCost: 'converges',
        // `include` — la relation qui porte `autoTranslateEnabled`, dont
        // `User` n'a aucune colonne (#3736). Elle voyage avec la ligne que
        // cette route lit DÉJÀ plutôt que dans une seconde requête, ce que le
        // `select` de la SSOT existe précisément pour permettre.
        //
        // `onDuplicate` la demande AUSSI, et ce n'est pas de la symétrie
        // décorative : une relecture de rejeu qui l'omettrait servirait le
        // DÉFAUT à la place de la valeur stockée — sur le seul chemin dont
        // personne ne regarde la sortie. Le COMPILATEUR le tient, mesuré :
        // `withMutationVerdict` intersecte les deux formes de retour, si bien
        // que retirer l'`include` d'un SEUL des deux sites fait perdre la
        // relation au type et `resolveAutoTranslateEnabled` refuse l'argument
        // (TS2559) — le témoin de projection en nomme l'intention.
        //
        // L'annonce #18924 part DANS l'op, juste après l'écriture (#19352) :
        // un rejeu ne rejoue pas l'op, donc « jamais d'annonce sur un rejeu »
        // tient sans test de verdict, et une conclusion du journal qui lève
        // après une écriture faite (500) ne fait plus perdre l'annonce. Une
        // écriture appliquée dont la RÉPONSE se perd non plus : la ligne se
        // relit, et l'instantané part s'il a changé, avant que l'erreur remonte.
        op: async () => {
          const written = await fastify.prisma.user
            .update({
              where: { id: userId },
              data: writtenUpdate,
              include: AUTO_TRANSLATE_PREFERENCE_SELECT,
            })
            .catch(async (error: unknown) => {
              await announceIfWrittenDespiteFailure(fastify, { userId: userId!, before: current });
              throw error;
            });
          try { await getCacheStore().del(authUserCacheKey(userId!)); } catch { /* best-effort */ }
          if (ownProfileSnapshotChanged(current, written)) {
            announcedInOp = true;
            announceOwnProfileUpdated(fastify, written);
          }
          return written;
        },
        onDuplicate: (resultId) => fastify.prisma.user.findUnique({
          where: { id: resultId },
          include: AUTO_TRANSLATE_PREFERENCE_SELECT,
        }),
      });

      try { await getCacheStore().del(authUserCacheKey(userId!)); } catch { /* best-effort */ }

      // #18924 — MES autres appareils : la charge PROPRE (langues comprises), sur
      // `user:<moi>` seulement. Les partenaires ont `user:updated` plus bas, et sa
      // charge publique. Seule une écriture qui A EU LIEU et qui CHANGE
      // l'instantané diffuse, et elle part DANS l'op journalisée (voir plus
      // haut) : la ligne écrite comparée à la ligne lue avant elle. Un réglage,
      // ou des noms et une bio renvoyés à l'identique par l'iOS publié ne
      // diffusent rien, et un rejeu n'annonce rien.
      //
      // Reste la reprise d'une réservation ABANDONNÉE (#19352) : l'écrivain
      // précédent est mort entre l'écriture et l'annonce, la ligne lue porte
      // peut-être déjà son écriture, et la comparaison ne verrait aucun
      // changement. L'annonce est un état ABSOLU arbitré par `updatedAt` : la
      // refaire sans comparer ne coûte qu'un message, la perdre laisse mes
      // autres appareils sur l'ancien instantané jusqu'au prochain `GET /me`.
      if (reclaimed && !announcedInOp) {
        announceOwnProfileUpdated(fastify, updatedUser);
      }

      // `autoTranslateEnabled` — ACCEPTÉE par les deux schémas du corps (AJV
      // `updateUserRequestSchema`, Zod `updateUserProfileSchema`) et JETÉE
      // jusqu'à #3736 : `updateData` ci-dessus ne compose que des colonnes de
      // `User`, où celle-ci n'existe pas. Son unique magasin est le document
      // `UserPreferences.application` — la SSOT le sait, ce site l'appelle
      // (`utils/auto-translate-preference.ts`) plutôt que de réécrire la
      // fusion, qui est la moitié du problème.
      //
      // Elle est SERVIE dans les deux cas, écrite ou non : le contrat de cette
      // route est un objet `user` COMPLET, et un client qui remplace son cache
      // par cette réponse ne doit pas y perdre une préférence qu'il n'a pas
      // touchée. Le chemin nominal — un corps qui ne la nomme pas — n'ouvre
      // pour cela AUCUNE requête : il lit la relation jointe ci-dessus.
      const autoTranslateEnabled =
        body.autoTranslateEnabled === undefined
          ? resolveAutoTranslateEnabled(updatedUser)
          : await writeAutoTranslateEnabled(fastify.prisma, userId!, body.autoTranslateEnabled);

      // Persister ne suffit pas : une ligne de préférences est par UTILISATEUR,
      // pas par appareil (`services/gateway/CLAUDE.md`). `applyCategoryWriteEffects`
      // est le site UNIQUE de ce qui suit une écriture de catégorie — les
      // crochets de stockage PUIS la diffusion `user:preferences-updated` — et
      // c'est lui, jamais une diffusion recopiée ici, qui garde ce site aligné
      // sur les quatre verbes de `/me/preferences/application`.
      if (body.autoTranslateEnabled !== undefined) {
        await applyCategoryWriteEffects(fastify, userId!, ['application']);
      }

      // Toggle de la visibilité publique du profil vocal. `updateMany` est
      // volontairement utilisé pour ne PAS lever P2025 quand l'utilisateur n'a
      // pas encore de modèle vocal : la requête affecte 0 ligne et le toggle est
      // un no-op silencieux (l'utilisateur n'a rien à exposer).
      if (body.voicePublic !== undefined) {
        await fastify.prisma.userVoiceModel.updateMany({
          where: { userId },
          data: { voicePublicAt: body.voicePublic ? new Date() : null },
        }).then(async ({ count }) => {
          // #19399 — mes autres appareils : seule une écriture qui a touché un modèle vocal change quoi que ce soit.
          if (count > 0) await announceOwnVoicePublic(fastify, userId!);
        });
      }

      // B3 (5.3) — un changement de langue doit rafraîchir le snapshot
      // `resolvedLanguages` des sockets connectés du user, sinon SOCKET_LANG_FILTER
      // continue de filtrer sur l'ancienne langue jusqu'à reconnexion. Best-effort.
      if (touchesLanguage) {
        // #9708 — les langues cibles des conversations de ce compte changent.
        announceConversationLanguageChange({ kind: 'reader-languages', userId: userId! });
        fastify.socketIOHandler?.getManager?.()?.refreshUserResolvedLanguages(userId!, {
          systemLanguage: updatedUser.systemLanguage,
          regionalLanguage: updatedUser.regionalLanguage,
          customDestinationLanguage: updatedUser.customDestinationLanguage,
          deviceLocale: updatedUser.deviceLocale,
        });
      }

      // Realtime propagation to conversation partners (tasks/socketio-events-cleanup.md #6).
      // Only public-facing fields matter to other users' cached profile view.
      //
      // Les quatre composants du nom voyagent en GROUPE, pas en delta. Le nom
      // rendu par un client est `displayName > « Prénom Nom » > username` : un
      // delta partiel (« firstName vaut désormais Bob ») est IRRECOMPOSABLE chez
      // le destinataire, qui ne stocke que le nom déjà composé — il lui manque
      // toujours les autres composants. Envoyer les quatre ensemble laisse chaque
      // client appliquer SON résolveur (`getUserDisplayName` web,
      // `APIConversationUser.name` iOS) au lieu d'en fabriquer une quatrième
      // copie côté serveur.
      if (touchesName) {
        const publicChanges = {
          displayName: updatedUser.displayName,
          firstName: updatedUser.firstName,
          lastName: updatedUser.lastName,
          username: updatedUser.username,
        };
        await refreshParticipantNameSnapshots(fastify.prisma, userId!, publicChanges)
          .catch((err: unknown) => logError(fastify.log, '[PROFILE_UPDATE] participant name refresh failed', err));
        fastify.notificationService?.emitUserUpdated({ userId: userId!, changes: publicChanges })
          .catch((err: unknown) => logError(fastify.log, '[PROFILE_UPDATE] emitUserUpdated failed', err));

        // Le nom résolu pour l'indicateur de frappe (`displayName` > « Prénom Nom »
        // > `username`) dérive de ces trois champs, mis en cache par StatusHandler.
        // Invalider ce cache pour que « X écrit… » reflète le nouveau nom sans
        // attendre l'expiration du TTL. Jumeau du refresh de langue ci-dessus.
        fastify.socketIOHandler?.getManager?.()?.refreshUserTypingIdentity(userId!);
      }

      if (touchesAccent) {
        announceProfileAccentToPartners(fastify, userId!, servedProfileAccentColor(updatedUser.profileAccentColor));
      }

      // #19384 — la fiche que les AUTRES lisent a changé (bio, ville, langues, voix) :
      // signal sans contenu vers ses lecteurs, qui la revalident par If-None-Match.
      if (touchesProfileFiche(body)) {
        void announceProfileChanged(fastify, { userId: userId! })
          .catch((error: unknown) => logWarn(fastify.log, '[PROFILE_UPDATE] profile-changed announce failed', error));
      }

      creditProfileMilestones(fastify, userId!, profileMilestonesReached(
        {
          bio: body.bio !== undefined,
          languages: body.regionalLanguage !== undefined || body.systemLanguage !== undefined,
        },
        updatedUser,
      ));

      // La MATRICE, jamais une copie (#4152).
      //
      // Ces trois sites composaient les permissions à la main, sur le seul
      // prédicat `role === 'ADMIN' || role === 'BIGBOSS'` : un MODERATOR qui
      // changeait son avatar recevait `canAccessAdmin: false` et voyait la
      // console d'administration DISPARAÎTRE de son écran — sans qu'aucun rôle
      // n'ait changé, et alors que le serveur continuait de l'autoriser.
      const permissions = servedUserPermissions(updatedUser.role as UserRoleEnum);

      return sendSuccess(reply, {
        user: {
          ...formatUserResponse({ ...updatedUser, autoTranslateEnabled }, permissions),
          city: updatedUser.city ?? null,
          cityCircle: updatedUser.cityCircle ?? null,
        },
        message: 'Profile updated successfully'
      });

    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        /* istanbul ignore next — authContext always set by authenticate preValidation */
        const userId = authContext?.userId || 'unknown';
        logError(fastify.log, `[PROFILE_UPDATE] Validation error for user ${userId}: ${JSON.stringify(error.issues)}`, error);
        return sendZodRefusal(reply, 'Invalid data', error);
      }

      logError(fastify.log, 'Update user profile error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}

/**
 * Update user avatar
 */
export async function updateUserAvatar(fastify: FastifyInstance) {
  fastify.patch('/users/me/avatar', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Update the authenticated user avatar image. Accepts a URL pointing to the avatar image.',
      tags: ['users'],
      summary: 'Update user avatar',
      body: {
        type: 'object',
        required: ['avatar'],
        properties: {
          avatar: { type: 'string', description: 'Avatar image URL or API path' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                user: userSchema,
                message: { type: 'string', example: 'Avatar updated successfully' }
              }
            }
          }
        },
        400: { description: 'Invalid image format', ...validationErrorResponseSchema },
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as AuthenticatedRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;

      const rawBody = request.body as { avatar?: unknown };
      if (typeof rawBody.avatar === 'string' && rawBody.avatar.startsWith('data:')) {
        return sendBadRequest(reply, 'Avatar must be a file URL. Data URI (base64) avatars are not accepted.');
      }

      fastify.log.info(`[AVATAR_UPDATE] User ${userId} updating avatar. Body: ${JSON.stringify(request.body)}`);

      const body = updateAvatarSchema.parse(request.body);

      fastify.log.info(`[AVATAR_UPDATE] Avatar URL validated: ${body.avatar}`);

      // Recalcul du taux de complétion (#3688) — l'avatar est un des cinq
      // champs de la formule ; les quatre autres sont relus pour la recomposer.
      const current = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: { displayName: true, bio: true, phoneNumber: true, email: true, avatar: true },
      });

      if (!(await identityImageIsCallers(fastify.prisma, { userId: userId!, reference: body.avatar, current: current?.avatar }))) {
        return sendBadRequest(reply, 'Invalid image format', { code: IDENTITY_IMAGE_NOT_OWNED });
      }

      const updatedUser = await fastify.prisma.user.update({
        where: { id: userId },
        data: {
          avatar: body.avatar,
          ...(current && {
            profileCompletionRate: calculateProfileCompletionRate({ ...current, avatar: body.avatar }),
          }),
        },
      });

      await releaseParticipantAvatarSnapshots(fastify.prisma, userId!)
        .catch((err: unknown) => logError(fastify.log, '[AVATAR_UPDATE] participant snapshot release failed', err));

      try { await getCacheStore().del(authUserCacheKey(userId!)); } catch { /* best-effort */ }

      fastify.notificationService?.emitUserUpdated({ userId: userId!, changes: { avatar: updatedUser.avatar } })
        .catch((err: unknown) => logError(fastify.log, '[AVATAR_UPDATE] emitUserUpdated failed', err));
      announceOwnProfileUpdated(fastify, updatedUser);

      fastify.log.info(`[AVATAR_UPDATE] Avatar updated successfully for user ${userId}`);

      if ((updatedUser.avatar ?? '').trim().length > 0) {
        creditProfileMilestones(fastify, userId!, ['profile.avatar']);
      }

      // La MATRICE, jamais une copie (#4152).
      //
      // Ces trois sites composaient les permissions à la main, sur le seul
      // prédicat `role === 'ADMIN' || role === 'BIGBOSS'` : un MODERATOR qui
      // changeait son avatar recevait `canAccessAdmin: false` et voyait la
      // console d'administration DISPARAÎTRE de son écran — sans qu'aucun rôle
      // n'ait changé, et alors que le serveur continuait de l'autoriser.
      const permissions = servedUserPermissions(updatedUser.role as UserRoleEnum);

      return sendSuccess(reply, {
        user: formatUserResponse(updatedUser, permissions),
        message: 'Avatar updated successfully'
      });

    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        logError(fastify.log, `[AVATAR_UPDATE] Validation error: ${JSON.stringify(error.issues)}`, error);
        return sendBadRequest(reply, 'Invalid image format');
      }

      logError(fastify.log, 'Update user avatar error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}

/**
 * Update user banner
 */
export async function updateUserBanner(fastify: FastifyInstance) {
  fastify.patch('/users/me/banner', {
    onRequest: [fastify.authenticate],
    schema: {
      description: 'Update the authenticated user banner image. Accepts a URL pointing to the banner image.',
      tags: ['users'],
      summary: 'Update user banner',
      body: {
        type: 'object',
        required: ['banner'],
        properties: {
          banner: { type: 'string', description: 'Banner image URL or API path' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                user: userSchema,
                message: { type: 'string', example: 'Banner updated successfully' }
              }
            }
          }
        },
        400: { description: 'Invalid image format', ...validationErrorResponseSchema },
        401: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as AuthenticatedRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;

      fastify.log.info(`[BANNER_UPDATE] User ${userId} updating banner`);

      const body = updateBannerSchema.parse(request.body);

      const current = await fastify.prisma.user.findUnique({ where: { id: userId }, select: { banner: true } });
      if (!(await identityImageIsCallers(fastify.prisma, { userId: userId!, reference: body.banner, current: current?.banner }))) {
        return sendBadRequest(reply, 'Invalid image format', { code: IDENTITY_IMAGE_NOT_OWNED });
      }

      const updatedUser = await fastify.prisma.user.update({
        where: { id: userId },
        data: { banner: body.banner },
      });

      try { await getCacheStore().del(authUserCacheKey(userId!)); } catch { /* best-effort */ }

      fastify.notificationService?.emitUserUpdated({ userId: userId!, changes: { banner: updatedUser.banner } })
        .catch((err: unknown) => logError(fastify.log, '[BANNER_UPDATE] emitUserUpdated failed', err));
      announceOwnProfileUpdated(fastify, updatedUser);

      fastify.log.info(`[BANNER_UPDATE] Banner updated successfully for user ${userId}`);

      // La MATRICE, jamais une copie (#4152).
      //
      // Ces trois sites composaient les permissions à la main, sur le seul
      // prédicat `role === 'ADMIN' || role === 'BIGBOSS'` : un MODERATOR qui
      // changeait son avatar recevait `canAccessAdmin: false` et voyait la
      // console d'administration DISPARAÎTRE de son écran — sans qu'aucun rôle
      // n'ait changé, et alors que le serveur continuait de l'autoriser.
      const permissions = servedUserPermissions(updatedUser.role as UserRoleEnum);

      return sendSuccess(reply, {
        user: formatUserResponse(updatedUser, permissions),
        message: 'Banner updated successfully'
      });

    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        logError(fastify.log, `[BANNER_UPDATE] Validation error: ${JSON.stringify(error.issues)}`, error);
        return sendBadRequest(reply, 'Invalid image format');
      }

      logError(fastify.log, 'Update user banner error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}
