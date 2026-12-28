/**
 * `GET /me/consents` et `PUT /me/consents/{purpose}` — l'adresse CANONIQUE
 * d'un consentement (#4348, fusion de #4335, suite de #4180).
 *
 * Avant ce lot, un consentement se lisait par `GET /voice/profile/consent`
 * (trois clés seulement — pas `dataProcessingConsentAt`) et s'écrivait par
 * `POST /voice/profile/consent` (`VoiceProfileService.updateConsent`), deux
 * routes montées sous `/voice/profile`, hors de tout préfixe `/me` — la
 * raison structurelle nommée par #4335 : aucune route enregistrée à
 * l'intérieur de ce plugin ne peut exposer un chemin `/me`. Ce fichier NEUF
 * ouvre l'adresse `/me/consents`, montage AUTONOME au même préfixe que
 * `me-permissions` (#4350) et `me-categories` (#4359) — même patron : pas de
 * parent qui pose déjà l'authentification, donc `onRequest:
 * [fastify.authenticate]` posé ICI, sur les deux routes.
 *
 * `POST /voice/profile/consent` n'est PAS touchée par ce lot : elle reste la
 * seule porte qui CASCADE l'octroi (accorder le clonage vocal accorde aussi,
 * en silence, ses trois dépendances si elles manquent). `PUT
 * /me/consents/{purpose}` reproduit la MÊME cascade au moment d'ACCORDER
 * (jamais au moment de RETIRER — retirer une clé ne touche que sa propre
 * colonne, comme `VoiceProfileService.updateConsent`) : sans elle, accorder
 * `voice-cloning` seul par cette route laisserait `voiceCloningEnabledAt`
 * posé pendant que `ConsentValidationService.hasVoiceCloningConsent` reste
 * `false` faute d'ancêtre — un consentement affiché « accordé » ici et
 * inactif partout ailleurs, exactement la divergence que #4180 a fermée côté
 * lecture. La hiérarchie reproduite est celle que documente
 * `ConsentValidationService` en tête de fichier :
 * `dataProcessingConsentAt → voiceDataConsentAt → voiceProfileConsentAt →
 * voiceCloningEnabledAt`. Fusionner les deux écrivains dans une seule route
 * (retirer `/voice/profile/consent`) est un suivi distinct — #4348 nomme
 * explicitement « compter les appels Android avant de retirer
 * `/voice/profile/consent` » comme un préalable non fait ici.
 *
 * ## Le régime des CINQ `purpose` — `analytics` rejoint la liste (#4709)
 *
 * Chaque `purpose` est adossé à UNE colonne `User.*ConsentAt` horodatée par
 * le SERVEUR — jamais un fabriqué pour l'apparence de la conformité. Ce
 * fichier disait autrefois que l'analytique produit n'avait pas besoin d'un
 * consentement horodaté, `allowAnalytics` (`PrivacyPreferenceSchema`) restant
 * une simple préférence opt-out gouvernée par `dataProcessingConsentAt`. Le
 * porteur a tranché l'inverse (#4709, 2026-09-02) : « le consentement à
 * l'analytique est REQUIS », et « un refus doit ARRÊTER la mesure,
 * fail-closed ». `analyticsConsentAt` est donc désormais une colonne réelle
 * de `schema.prisma`, `PUT /me/consents/analytics` l'écrit, et
 * `ConsentValidationService` exige `hasAnalyticsConsent` (pas seulement
 * `hasDataProcessingConsent`) pour laisser passer `allowAnalytics: true`.
 *
 * `analytics` est un ENFANT DIRECT de `data-processing`, pas un maillon de
 * plus dans la chaîne vocale — voir `CONSENT_PARENT`
 * (`@meeshy/shared/types/consents`) et `ancestorsOf` ci-dessous, qui remonte
 * désormais cette carte au lieu de découper `CONSENT_PURPOSES` par préfixe.
 *
 * ## `policyVersion` — une version, pas un historique par consentement
 *
 * `schema.prisma` ne porte AUCUNE colonne pour horodater « sous quelle
 * version de la politique ce consentement précis a été donné » — ni sur
 * `User`, ni ailleurs. Ajouter cinq colonnes pour le savoir est un choix de
 * schéma que ni #4348 ni #4335 ne tranchent, et qui engage une décision de
 * gouvernance (garder un historique versionné) hors du périmètre de ce lot.
 * `CONSENT_POLICY_VERSION` est donc une valeur UNIQUE, globale, qui nomme la
 * politique EN VIGUEUR : `GET` la sert identique sur les cinq `purpose`
 * (elle ne prétend pas savoir sous quelle version tel consentement a été
 * donné — seulement quelle version est en vigueur AUJOURD'HUI), et `PUT`
 * EXIGE qu'elle soit citée en retour et REFUSE (409) toute valeur différente
 * — un client qui accepterait une politique déjà périmée ne consentirait pas
 * à celle qui compte. C'est le sens que `policyVersion` peut porter SANS
 * schéma nouveau ; un historique par consentement reste un suivi ouvert, pas
 * une omission silencieuse.
 *
 * ## `revokedAt` — toujours `null`, jamais fabriqué
 *
 * Aucune colonne ne conserve la date d'un retrait : `*ConsentAt` repasse à
 * `null` sur revocation, et la date du retrait lui-même n'est nulle part.
 * `revokedAt` est donc rendu (clé présente uniquement quand `granted` est
 * `false`, jamais aux côtés de `grantedAt`) mais vaut toujours `null` — c'est
 * une réponse honnête (« nous ne savons pas quand »), jamais une date
 * inventée. Fabriquer une date ici referait exactement l'erreur que #4180 a
 * fermée : une affirmation datée que le serveur ne peut pas prouver.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { WITHDRAWALS_THAT_DETACH, detachBehaviourOf } from '../../services/social/consentWithdrawal';
import { z } from 'zod';
import {
  AGENT_CONSENT_PURPOSES,
  CONSENT_PURPOSES,
  CONSENT_PARENT,
  GAME_CONSENT_PURPOSES,
  isConsentPurpose,
  isGameConsentPurpose,
  type AgentConsentPurpose,
  type ConsentPurpose,
  type GameConsentPurpose,
} from '@meeshy/shared/types/consents';
import { GameRefusal } from '../../services/game/GameRefusal';
import { LeagueService } from '../../services/game/LeagueService';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { zodIssueSchema, issuesServies } from '../../utils/zod-issue-schema';
import { ConsentValidationService } from '../../services/ConsentValidationService';
import { CONSENT_POLICY_VERSION } from '../../services/consentPolicyVersion';
import { getOfficialAgentHost } from '../../services/official-agent/host';
import { logError } from '../../utils/logger';
import {
  sendSuccess,
  sendUnauthorized,
  sendNotFound,
  sendBadRequest,
  sendError,
  sendInternalError,
  sendForbidden,
} from '../../utils/response.js';
import { isVoiceCloningAgeAdmitted } from '@meeshy/shared/utils/age';
import { agentConsentVersion, isAgentConsentCurrent } from '@meeshy/shared/utils/agent-consent';

/**
 * Les QUATRE `purpose`, dans l'ORDRE de la hiérarchie de dépendance
 * (racine → feuille) — c'est cet ORDRE, pas une table séparée, qui porte la
 * chaîne : les ancêtres d'un `purpose` sont tout ce qui le précède dans ce
 * tableau.
 */
export { CONSENT_PURPOSES, type ConsentPurpose } from '@meeshy/shared/types/consents';

type ConsentColumn =
  | 'dataProcessingConsentAt'
  | 'analyticsConsentAt'
  | 'voiceDataConsentAt'
  | 'voiceProfileConsentAt'
  | 'voiceCloningEnabledAt';

const PURPOSE_COLUMN: Readonly<Record<ConsentPurpose, ConsentColumn>> = {
  'data-processing': 'dataProcessingConsentAt',
  analytics: 'analyticsConsentAt',
  'voice-data': 'voiceDataConsentAt',
  'voice-profile': 'voiceProfileConsentAt',
  'voice-cloning': 'voiceCloningEnabledAt',
};

type ConsentColumns = Record<ConsentColumn, Date | null>;

const CONSENT_SELECT: Readonly<Record<ConsentColumn, true>> = {
  dataProcessingConsentAt: true,
  analyticsConsentAt: true,
  voiceDataConsentAt: true,
  voiceProfileConsentAt: true,
  voiceCloningEnabledAt: true,
};

export { CONSENT_POLICY_VERSION };

/**
 * Les ancêtres d'un `purpose`, racine d'abord — jamais lui-même. Remonte
 * `CONSENT_PARENT` (un ARBRE, depuis #4709) plutôt que de découper
 * `CONSENT_PURPOSES` par préfixe : un slice supposerait un ordre total, que
 * `analytics` (enfant de `data-processing`, frère de `voice-data`) ne
 * respecte plus.
 */
function ancestorsOf(purpose: ConsentPurpose): readonly ConsentPurpose[] {
  const chain: ConsentPurpose[] = [];
  let current = CONSENT_PARENT[purpose];
  while (current) {
    chain.unshift(current);
    current = CONSENT_PARENT[current];
  }
  return chain;
}

type ConsentEntry = {
  purpose: ConsentPurpose | GameConsentPurpose | AgentConsentPurpose;
  granted: boolean;
  grantedAt?: string;
  revokedAt?: null;
  policyVersion: string;
  source: 'server';
};

/**
 * L'UNIQUE projection colonne → entrée servie — partagée par `GET` (les
 * cinq `purpose`) et par `PUT` (le `purpose` visé, dans sa réponse). Un
 * consentement accordé ne porte QUE `grantedAt` ; un consentement absent ou
 * retiré ne porte QUE `revokedAt` (toujours `null`, voir doc-comment de
 * module) — jamais les deux à la fois sur la même entrée.
 */
function buildConsentEntry(
  purpose: ConsentPurpose | GameConsentPurpose | AgentConsentPurpose,
  grantedAt: Date | null,
  policyVersion: string = CONSENT_POLICY_VERSION,
): ConsentEntry {
  if (grantedAt) {
    return {
      purpose,
      granted: true,
      grantedAt: grantedAt.toISOString(),
      policyVersion,
      source: 'server',
    };
  }
  return {
    purpose,
    granted: false,
    revokedAt: null,
    policyVersion,
    source: 'server',
  };
}

/** L'accord à l'agent (#24284), jugé par la même loi que l'envoi : un accord pour un autre fournisseur n'en est plus un. */
async function agentConsentEntries(user: { aiAgentConsentAt: Date | null; aiAgentConsentVersion: string | null }): Promise<ConsentEntry[]> {
  const availability = await getOfficialAgentHost()?.availability();
  const terms = { policyVersion: CONSENT_POLICY_VERSION, provider: availability?.provider ?? null };
  const current = isAgentConsentCurrent({ consentedAt: user.aiAgentConsentAt, version: user.aiAgentConsentVersion }, terms);
  return AGENT_CONSENT_PURPOSES.map((purpose) => buildConsentEntry(purpose, current ? user.aiAgentConsentAt : null, agentConsentVersion(terms)));
}

/**
 * Débit par COMPTE, jamais par IP — même piège que #4334/#4347/#4359 :
 * `hook: 'preHandler'` place le seau APRÈS l'authentification, posée ICI en
 * `onRequest` (montage autonome, voir doc-comment de module). Deux seuils
 * distincts, comme le fixe le commentaire de fusion de #4348/#4335:
 * `read` (120/min, un écran de réglages relit souvent) et `write` (20 PAR
 * HEURE — un consentement ne se bascule pas en boucle, et c'est un geste
 * juridiquement significatif).
 *
 * ## `skipOnError: true` — le sens de l'échec, PESÉ puis écrit (#4687)
 *
 * Ces deux seaux héritaient du côté ouvert sans que personne l'ait décidé :
 * `registerGlobalRateLimiter` (`middleware/rate-limiter.ts`) enregistre le
 * plugin avec `skipOnError: true`, et `mergeParams` (`Object.assign`,
 * @fastify/rate-limit `index.js:190`) l'étale dans toute config muette — alors
 * que le DÉFAUT DU PLUGIN vaut `false` (`index.js:138`), ce qui fait lire
 * l'omission comme prudente à qui va vérifier dans la dépendance. La valeur ne
 * change pas ; ce qui change est qu'elle est désormais CHOISIE.
 *
 * Le choix se pèse entre deux extrêmes, pas entre « strict » et « laxiste ».
 * Une route qui déclare `config.rateLimit` perd le limiteur global — `onRoute`
 * (`index.js:174`) monte le sien À LA PLACE, jamais en plus. Fermé, une panne
 * du magasin de compteurs répond 500 à CHAQUE requête de `/me/consents`, pas
 * seulement à celles qui dépassent (`index.js:301`) ; ouvert, ces deux routes
 * n'ont plus aucun plafond pendant la panne.
 *
 * Trois mesures ont décidé, et la première contredit l'intuition :
 *
 * 1. **Il n'y a PAS de journal de consentement à protéger.** Un consentement
 *    vit dans UNE colonne `User.*ConsentAt` (`PURPOSE_COLUMN`), écrasée à
 *    chaque `PUT` ; `schema.prisma` ne porte aucune table d'historique, et le
 *    doc-comment de module dit que la versionner reste hors périmètre. Une
 *    rafale ne peut donc pas polluer la preuve d'un choix : elle réécrit un
 *    horodatage que seule la DERNIÈRE valeur porte.
 * 2. **Rien ne part vers un tiers, et rien n'est créé.** Le `PUT` fait deux
 *    requêtes Prisma sur la ligne de L'APPELANT, sans e-mail, sans push, sans
 *    diffusion, sans ligne nouvelle. L'abus que le côté fermé préviendrait est
 *    auto-adressé et ne survit pas à la panne.
 * 3. **Ce `PUT` est le coupe-circuit de l'utilisateur.** `granted: false` met
 *    la colonne à `null`, et `ConsentValidationService` lit exactement ces
 *    colonnes pour autoriser (ou refuser) le traitement audio et le clonage
 *    vocal. Répondre 500 à un RETRAIT pendant une panne Redis laisse tourner
 *    le traitement sous un consentement que la personne est en train
 *    d'enlever, sans trace de sa tentative.
 *
 * C'est la forme que le dépôt nomme déjà `'ouvert'` : on n'enferme pas
 * quelqu'un dans un appel qu'il ne peut plus quitter (`ROUTE_RATE_LIMITS`,
 * `middleware/rate-limit.ts`), on ne laisse pas un intrus connecté
 * (`routes/auth/revoke-all-sessions.ts`). Le `read` suit le `write` : lui
 * répondre 500 couperait l'écran qui AFFICHE les consentements au moment
 * précis où l'on cherche à en retirer un.
 *
 * **Ce choix se repèse le jour où un HISTORIQUE de consentement est ajouté au
 * schéma** — une table qui accumule une ligne par bascule ferait de la mesure
 * 1 son contraire, et le côté fermé redeviendrait le bon.
 */
function consentRateLimitConfig(usage: 'read' | 'write') {
  const max = usage === 'read' ? 120 : 20;
  const timeWindow = usage === 'read' ? '1 minute' : '1 hour';
  return {
    max,
    timeWindow,
    hook: 'preHandler' as const,
    skipOnError: true,
    keyGenerator: (request: FastifyRequest) => {
      const userId = request.auth?.userId;
      return userId ? `consents:${usage}:${userId}` : `consents:${usage}:ip:${request.ip}`;
    },
    errorResponseBuilder: () => ({
      success: false,
      error: `Trop de requêtes (consents/${usage}). Veuillez patienter.`,
      statusCode: 429,
    }),
  };
}

type GameConsentColumns = { publicLeagueConsentAt?: Date | null };

const gameConsentColumn = (user: GameConsentColumns, purpose: GameConsentPurpose): Date | null =>
  purpose === 'public-league' ? (user.publicLeagueConsentAt ?? null) : null;

const consentEntrySchema = {
  type: 'object',
  properties: {
    purpose: { type: 'string', enum: [...CONSENT_PURPOSES] },
    granted: { type: 'boolean' },
    grantedAt: { type: 'string', format: 'date-time' },
    revokedAt: { type: 'string', format: 'date-time', nullable: true },
    policyVersion: { type: 'string' },
    source: { type: 'string', example: 'server' },
  },
} as const;

/**
 * Les consentements du JEU : servis à CÔTÉ de `consents` (jamais dedans — un ancien
 * client décode `purpose` en énumération fermée), sous la même forme d'entrée.
 */
const gameConsentEntrySchema = {
  ...consentEntrySchema,
  properties: { ...consentEntrySchema.properties, purpose: { type: 'string', enum: [...GAME_CONSENT_PURPOSES] } },
} as const;

/** L'accord de l'agent Meeshy (#24284) : lu ici, à côté lui aussi ; il s'écrit par `PUT /me/agent`. */
const agentConsentEntrySchema = {
  ...consentEntrySchema,
  properties: { ...consentEntrySchema.properties, purpose: { type: 'string', enum: [...AGENT_CONSENT_PURPOSES] } },
} as const;

const derivedSchema = {
  type: 'object',
  properties: {
    canTranscribeAudio: { type: 'boolean' },
    canTranslateAudio: { type: 'boolean' },
    canUseVoiceCloning: { type: 'boolean' },
    canCollectAnalytics: { type: 'boolean' },
  },
} as const;

/**
 * ## Pourquoi un refus doit DÉCLARER ce qu'il ajoute (#4487)
 *
 * `sendError` étale `details` à la RACINE de l'enveloppe, et
 * fast-json-stringify RETIRE en silence toute propriété que le schéma de
 * réponse ne déclare pas. Un champ d'appoint non déclaré est donc calculé,
 * passé, sérialisé — puis jeté au dernier mètre : le serveur savait quel
 * champ manquait et n'avait aucun moyen de le dire. C'est ce silence qui a
 * fait conclure à tort à une route cassée pendant la vérification de #4348.
 *
 * L'enveloppe reste à site UNIQUE (`errorResponseSchema`) : on l'ÉTEND, on ne
 * la recopie pas — recopier l'aurait figée au jour de ce lot. Et la forme
 * déclarée est celle que Zod émet RÉELLEMENT, jamais une projection maison :
 * une seconde forme divergerait de la première au premier changement de
 * version de Zod, et `path` seul ne dit pas tout (une clé refusée par
 * `.strict()` vit dans `keys`, `path` restant vide).
 */

const badRequestResponseSchema = {
  ...errorResponseSchema,
  properties: {
    ...errorResponseSchema.properties,
    issues: {
      type: 'array',
      items: zodIssueSchema,
      description: 'Une entrée par champ refusé par le schéma du corps',
    },
    allowedPurposes: {
      type: 'array',
      items: { type: 'string', enum: [...CONSENT_PURPOSES] },
      description: "Les purpose acceptés, quand celui de l'URL est inconnu",
    },
  },
} as const;

const policyConflictResponseSchema = {
  ...errorResponseSchema,
  properties: {
    ...errorResponseSchema.properties,
    expectedPolicyVersion: {
      type: 'string',
      description:
        'La version EN VIGUEUR, lisible par une machine : un client dont la ' +
        'constante a dérivé se recale sans relire GET /me/consents.',
    },
  },
} as const;

/**
 * `PUT` n'accepte QUE `{ granted, policyVersion }` — `.strict()` rejette
 * toute clé de plus, en particulier `grantedAt`/`revokedAt` : le serveur
 * pose la date, JAMAIS le client (#4180, répété par le critère 2 de #4335).
 */
const PutConsentBodySchema = z
  .object({
    granted: z.boolean(),
    policyVersion: z.string().min(1),
  })
  .strict();

/** Le `data` de `GET /me/consents` — partagé avec `GET /me/preferences?include=consents` (C20). */
export const consentsDataSchema = {
  type: 'object',
  properties: {
    consents: { type: 'array', items: consentEntrySchema },
    gameConsents: { type: 'array', items: gameConsentEntrySchema },
    agentConsents: { type: 'array', items: agentConsentEntrySchema },
    derived: derivedSchema,
  },
} as const;

/** `null` : le compte n'existe plus. Le bloc dérivé vient de `ConsentValidationService`, jamais recalculé ici (#4335). */
export async function readMyConsents(prisma: FastifyInstance['prisma'], consentService: ConsentValidationService, userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { ...CONSENT_SELECT, publicLeagueConsentAt: true, aiAgentConsentAt: true, aiAgentConsentVersion: true },
  });
  if (!user) return null;

  const status = await consentService.getConsentStatus(userId);
  return {
    consents: CONSENT_PURPOSES.map((purpose) => buildConsentEntry(purpose, (user as ConsentColumns)[PURPOSE_COLUMN[purpose]])),
    gameConsents: GAME_CONSENT_PURPOSES.map((purpose) => buildConsentEntry(purpose, gameConsentColumn(user as GameConsentColumns, purpose))),
    agentConsents: await agentConsentEntries(user),
    derived: {
      canTranscribeAudio: status.canTranscribeAudio,
      canTranslateAudio: status.canTranslateAudio,
      canUseVoiceCloning: status.canUseVoiceCloning,
      canCollectAnalytics: status.hasAnalyticsConsent,
    },
  };
}

export async function meConsentsRoutes(fastify: FastifyInstance) {
  const consentService = new ConsentValidationService(fastify.prisma);

  // ═══════════════════════════════════════════════════════════════════════
  // GET /me/consents
  // ═══════════════════════════════════════════════════════════════════════
  fastify.get(
    '/consents',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: consentRateLimitConfig('read') },
      schema: {
        description:
          'Lire les cinq consentements horodatés côté serveur (data-processing, ' +
          'analytics, voice-data, voice-profile, voice-cloning), plus le bloc dérivé calculé ' +
          'par ConsentValidationService.',
        tags: ['me', 'consents'],
        summary: 'Get consents',
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: consentsDataSchema,
            },
          },
          401: errorResponseSchema,
          404: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      const userId = request.auth?.userId;
      if (!userId) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      try {
        const served = await readMyConsents(fastify.prisma, consentService, userId);
        return served ? sendSuccess(reply, served) : sendNotFound(reply, 'USER_NOT_FOUND');
      } catch (error) {
        logError('Error fetching consents', error, { source: 'me-consents-routes' });
        return sendInternalError(reply, 'FETCH_ERROR', { message: 'Failed to fetch consents' });
      }
    }
  );

  // ═══════════════════════════════════════════════════════════════════════
  // PUT /me/consents/:purpose
  // ═══════════════════════════════════════════════════════════════════════
  fastify.put<{ Params: { purpose: string } }>(
    '/consents/:purpose',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: consentRateLimitConfig('write') },
      schema: {
        description:
          'Accorder ou retirer UN consentement. Le serveur pose `new Date()` ou ' +
          '`null` — aucune date reçue du client. `policyVersion` doit citer la ' +
          'politique en vigueur, sinon 409.',
        tags: ['me', 'consents'],
        summary: 'Update one consent',
        params: {
          type: 'object',
          properties: { purpose: { type: 'string' } },
          required: ['purpose'],
        },
        body: { type: 'object' },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: consentEntrySchema,
            },
          },
          400: badRequestResponseSchema,
          401: errorResponseSchema,
          403: errorResponseSchema,
          404: errorResponseSchema,
          409: policyConflictResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request: FastifyRequest<{ Params: { purpose: string } }>, reply: FastifyReply) => {
      const userId = request.auth?.userId;
      if (!userId) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const { purpose } = request.params;
      if (!isConsentPurpose(purpose) && !isGameConsentPurpose(purpose)) {
        return sendBadRequest(reply, 'UNKNOWN_CONSENT_PURPOSE', {
          message: `purpose doit être l'un de : ${CONSENT_PURPOSES.join(', ')}`,
          details: { allowedPurposes: [...CONSENT_PURPOSES] },
        });
      }

      let body: z.infer<typeof PutConsentBodySchema>;
      try {
        body = PutConsentBodySchema.parse(request.body);
      } catch (error) {
        if (error instanceof z.ZodError) {
          // #4487 — `issues`, étalé à la racine par `details`, et déclaré
          // par `badRequestResponseSchema`, monté sur le 400 de cette route.
          //
          // `details` est étalé à la RACINE de l'enveloppe, et
          // `fast-json-stringify` retire toute propriété que le schéma de
          // réponse ne déclare PAS. Le serveur savait exactement quel champ
          // manquait, le sérialisait, et le jetait — l'appelant recevait
          // `{"error":"VALIDATION_ERROR","message":"VALIDATION_ERROR"}`, sans
          // rien. Ce n'est pas théorique : c'est ce qui m'a fait conclure à
          // tort à une route cassée en vérifiant #4348 sur staging, alors
          // qu'il manquait seulement `policyVersion` au corps.
          //
          // La correction a donc DEUX moitiés, et une seule ne sert à rien :
          // le schéma déclare `issues` (avec `zodIssueSchema`), et le
          // handler sert `issues`. Ce site a servi `violations` pendant un
          // temps — la clé générique de l'enveloppe — pendant que le schéma
          // déclarait déjà la forme riche : le corps servi ne portait alors
          // ni l'un ni l'autre au complet, et les trois témoins du fichier
          // `consents-refus-motive.test.ts` étaient rouges.
          //
          // La forme est celle de Zod, RÉELLE et non supposée : `path` est
          // un TABLEAU (le témoin le compare à `['policyVersion']`), et une
          // clé refusée par `strict` laisse `path` vide en nommant la clé
          // dans `keys` — deux faits mesurés, pas déduits.
          return sendBadRequest(reply, 'VALIDATION_ERROR', {
            details: { issues: issuesServies(error.issues) },
          });
        }
        throw error;
      }

      if (body.policyVersion !== CONSENT_POLICY_VERSION) {
        return sendError(reply, 409, 'CONSENT_POLICY_VERSION_MISMATCH', {
          message:
            `La politique de confidentialité a changé (version en vigueur : ` +
            `${CONSENT_POLICY_VERSION}) — relire GET /me/consents avant de renvoyer ce PUT.`,
          details: { expectedPolicyVersion: CONSENT_POLICY_VERSION },
        });
      }

      if (isGameConsentPurpose(purpose)) {
        return writeGameConsent(fastify, reply, { userId, purpose, granted: body.granted });
      }

      try {
        const existing = await fastify.prisma.user.findUnique({
          where: { id: userId },
          select: { ...CONSENT_SELECT, birthDate: true },
        });

        if (!existing) {
          return sendNotFound(reply, 'USER_NOT_FOUND');
        }

        // Le clonage vocal ne demande pas l'âge (#26323) ; une date déjà déclarée
        // de moins de 18 ans le refuse (#17309). Le retrait reste toujours libre.
        if (purpose === 'voice-cloning' && body.granted && !isVoiceCloningAgeAdmitted(existing.birthDate, new Date())) {
          return sendForbidden(reply, 'VOICE_CLONING_AGE_REQUIRED', {
            code: 'VOICE_CLONING_AGE_REQUIRED',
            message: 'Le clonage vocal est réservé aux personnes de 18 ans révolus.',
          });
        }

        const existingColumns = existing as ConsentColumns;
        const targetColumn = PURPOSE_COLUMN[purpose];
        const updateData: Partial<ConsentColumns> = {};

        if (body.granted) {
          const now = new Date();
          // La cible reçoit TOUJOURS `now()` — un octroi explicite est un
          // évènement neuf, même si la colonne portait déjà une date.
          updateData[targetColumn] = now;
          // Les ANCÊTRES ne sont posés que s'ils manquent — reproduit la
          // cascade de `VoiceProfileService.updateConsent` (voir doc-comment
          // de module) sans jamais écraser un octroi antérieur.
          for (const ancestor of ancestorsOf(purpose)) {
            const ancestorColumn = PURPOSE_COLUMN[ancestor];
            if (!existingColumns[ancestorColumn]) {
              updateData[ancestorColumn] = now;
            }
          }
        } else {
          // Un retrait ne touche QUE sa propre colonne — jamais ses
          // ancêtres ni ses dépendants (même choix que
          // `VoiceProfileService.updateConsent`).
          updateData[targetColumn] = null;
        }

        const updated = await fastify.prisma.user.update({
          where: { id: userId },
          data: { ...updateData, ...analyticsRefusalUpdate(purpose, body.granted, { ...existingColumns, ...updateData }) },
          select: CONSENT_SELECT,
        });

        // Retirer l'analyse (ou son parent) détache le comportement déjà rangé (#10499, O4).
        if (!body.granted && WITHDRAWALS_THAT_DETACH.has(purpose)) {
          await detachBehaviourOf(fastify.prisma, userId);
        }

        const entry = buildConsentEntry(purpose, (updated as ConsentColumns)[targetColumn]);
        return sendSuccess(reply, entry);
      } catch (error) {
        logError('Error updating consent', error, { source: 'me-consents-routes' });
        return sendInternalError(reply, 'UPDATE_ERROR', { message: 'Failed to update consent' });
      }
    }
  );
}

/**
 * Le REFUS d'analyse se SOUVIENT (#10499) : `analyticsConsentAt` absent ne
 * distingue pas « jamais tranché » de « retiré ». Retirer l'analyse ou son
 * parent date `analyticsConsentWithdrawnAt` — la passerelle range alors ce
 * compte en `denied` (aucune ligne de comportement) ; un octroi qui laisse
 * l'analyse ET son parent posés l'efface. Tout autre octroi n'y touche pas.
 */
function analyticsRefusalUpdate(
  purpose: ConsentPurpose,
  granted: boolean,
  after: Partial<ConsentColumns>,
): { analyticsConsentWithdrawnAt?: Date | null } {
  if (!granted) return WITHDRAWALS_THAT_DETACH.has(purpose) ? { analyticsConsentWithdrawnAt: new Date() } : {};
  const analyticsLineage = purpose === 'analytics' || purpose === 'data-processing';
  return analyticsLineage && after.analyticsConsentAt && after.dataProcessingConsentAt
    ? { analyticsConsentWithdrawnAt: null }
    : {};
}

/**
 * L'écriture d'un consentement de JEU — la MÊME colonne que `POST /me/game/league/consent`,
 * écrite par le MÊME service (`LeagueService.setConsent`) : deux portes qui écriraient
 * chacune la leur divergeraient (conformité A-1, A-14). Daté par le serveur ; l'octroi
 * refuse ce que la loi de la ligue refuse (niveau, majorité) ; le retrait emporte le
 * pseudonyme et l'appartenance. Accorder le consentement de jeu pose AUSSI
 * `data-processing` s'il manque, comme la cascade des autres consentements.
 */
async function writeGameConsent(
  fastify: FastifyInstance,
  reply: FastifyReply,
  params: { readonly userId: string; readonly purpose: GameConsentPurpose; readonly granted: boolean },
) {
  try {
    await new LeagueService(fastify.prisma).setConsent({
      userId: params.userId,
      consent: params.granted,
      policyVersion: CONSENT_POLICY_VERSION,
    });
    if (params.granted) {
      await fastify.prisma.user.updateMany({
        where: { id: params.userId, OR: [{ dataProcessingConsentAt: null }, { dataProcessingConsentAt: { isSet: false } }] },
        data: { dataProcessingConsentAt: new Date() },
      });
    }
    const row = await fastify.prisma.user.findUnique({ where: { id: params.userId }, select: { publicLeagueConsentAt: true } });
    return sendSuccess(reply, buildConsentEntry(params.purpose, row?.publicLeagueConsentAt ?? null));
  } catch (error) {
    if (error instanceof GameRefusal) {
      return sendError(reply, 409, error.code, { code: error.code, ...(error.details ? { details: { ...error.details } } : {}) });
    }
    logError('Error updating game consent', error, { source: 'me-consents-routes' });
    return sendInternalError(reply, 'UPDATE_ERROR', { message: 'Failed to update consent' });
  }
}
