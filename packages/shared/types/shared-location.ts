/**
 * LE PARTAGE TEMPORAIRE DE POSITION À DES PERSONNES (#14109, #16980 ; spec cercles
 * § 1.3, § 1.5, § 4).
 *
 * Il s'ajoute au partage DANS UNE CONVERSATION (`location:live-*`, `LocationHandler`),
 * qui ne change pas. Ici l'audience est une liste de personnes choisies, et chacune
 * reçoit la position à la précision que l'émetteur lui a donnée :
 *
 * 1. `location:share-start` {@link SharedLocationStartPayload} : l'émetteur choisit ses
 *    destinataires, leur précision et la durée, et envoie sa position COMPLÈTE. Le
 *    serveur la garde, scellée au repos, jusqu'au terme ; démarrer de nouveau remplace
 *    le partage (un destinataire retiré n'en voit plus rien) ;
 * 2. `location:share-update` {@link SharedLocationUpdatePayload} : une nouvelle position ;
 * 3. chaque destinataire reçoit `location:share-changed` ({@link SharedLocationChangedEventData}),
 *    TRONQUÉ : la loi d'accès (`location.temporary`, dès Ami, sans blocage) ET le choix
 *    de l'émetteur. Une position floutée est posée au centre de sa maille, avec le rayon
 *    du flou ; la précision réelle de l'appareil ne part que pour `exact` ;
 * 4. `location:share-stop` → `location:share-ended` chez qui voyait le partage. Une
 *    baisse sous Ami, un blocage ou un retrait l'envoient aussi ; une remontée fait
 *    revenir la dernière position conservée, sans nouvel envoi ;
 * 5. le terme n'émet rien : chaque client cache le partage à `expiresAt`. Chaque
 *    destinataire peut avoir SA échéance (`recipients[].expiresInSeconds`, #18205), plus
 *    proche que le terme : la passerelle la tient (passé elle, plus rien ne part vers lui,
 *    rattrapage et remontée de cercle compris) et lui sert la sienne en `expiresAt`, jamais
 *    le terme du partage. Sans elle (client d'avant #18205), le terme vaut pour tous.
 *    Un serveur d'avant #18205 refuse la clé (`INVALID`) : le client renvoie alors la liste
 *    sans échéances ;
 * 6. `GET /relations/locations` rattrape, à la connexion, les partages servis au lecteur ;
 * 7. LA LISTE SEULE (#19284, #18580) : un retrait ou une échéance republie la liste SANS
 *    `position`. La passerelle reprend la position COMPLÈTE du partage en cours, avec son
 *    heure (le point n'est pas rafraîchi) et la maille retenue de chaque destinataire
 *    restant : l'appareil qui retire n'envoie jamais la sienne. Une liste seule ne fait que
 *    retirer : une personne qui n'est plus servie est ignorée, la précision ne monte pas, le
 *    terme et les échéances ne reculent pas ; si personne ne reste, ou sans partage en cours,
 *    `NOT_SHARING` (et le partage est arrêté). Une passerelle d'avant
 *    refuse une charge sans position (`INVALID`) : le client renvoie alors sa position ;
 * 8. PLUSIEURS APPAREILS d'un même compte (#18389) : la passerelle ne connaît qu'UN partage
 *    par compte, et c'est lui qui fait foi. Après chaque démarrage ou arrêt accepté, elle
 *    annonce `location:share-own-changed` à tous les appareils du compte ; chacun relit
 *    `GET /relations/locations/mine` ({@link SharedLocationOwnSnapshot}) et se recale, en
 *    gardant ses propres retraits en attente. Un appareil n'y rajoute donc plus une
 *    personne qu'un autre a retirée, et n'en efface plus une qu'un autre a ajoutée.
 */
import { z } from 'zod';
import type { LocationKnownItem } from './location-ask.js';

import {
  SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS,
  SHARED_LOCATION_ARRIVAL_ETA_MAX_SECONDS,
  SHARED_LOCATION_DURATIONS_MINUTES,
  SHARED_LOCATION_PRECISIONS,
  SHARED_LOCATION_REQUEST_KINDS,
  SHARED_LOCATION_RECIPIENT_DEADLINE_MAX_SECONDS,
  SHARED_LOCATION_MOTIONS,
  SHARED_LOCATION_RECIPIENTS_MAX,
  SHARED_LOCATION_SOURCES,
  type SharedLocationCircle,
  type SharedLocationErrorCode,
  type SharedLocationMotion,
  type SharedLocationPrecision,
  type SharedLocationRequestKind,
  type SharedLocationSource,
} from './shared-location-constants.js';

export * from './shared-location-constants.js';

const objectId = z.string().regex(/^[a-f0-9]{24}$/i);

export const sharedLocationPositionSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().nonnegative().max(100_000).optional(),
    /** ADDITIF (#19887) : un serveur antérieur refuse la clé, le client renvoie alors sans elle. */
    motion: z.enum(SHARED_LOCATION_MOTIONS).optional(),
    /**
     * « Jusqu'à l'arrivée » (#24706) : ce que l'appareil a calculé vers SA destination, qui ne voyage jamais.
     * ADDITIF : un serveur antérieur refuse la clé (`INVALID`) ; le client ne l'envoie que sur `acceptsArrival`.
     */
    arrival: z
      .object({
        etaSeconds: z.number().int().nonnegative().max(SHARED_LOCATION_ARRIVAL_ETA_MAX_SECONDS),
        remainingMeters: z.number().int().nonnegative().max(SHARED_LOCATION_ARRIVAL_DISTANCE_MAX_METERS),
      })
      .strict()
      .optional(),
  })
  .strict();
export type SharedLocationPosition = z.infer<typeof sharedLocationPositionSchema>;

export const sharedLocationStartPayloadSchema = z
  .object({
    recipients: z
      .array(
        z
          .object({
            userId: objectId,
            precision: z.enum(SHARED_LOCATION_PRECISIONS).optional(),
            expiresInSeconds: z.number().int().positive().max(SHARED_LOCATION_RECIPIENT_DEADLINE_MAX_SECONDS).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(SHARED_LOCATION_RECIPIENTS_MAX)
      .refine((list) => new Set(list.map((r) => r.userId.toLowerCase())).size === list.length),
    durationMinutes: z.union([z.literal(SHARED_LOCATION_DURATIONS_MINUTES[0]), z.literal(SHARED_LOCATION_DURATIONS_MINUTES[1])]),
    /** Absente : « liste seule » (#19284) — la passerelle reprend la position du partage en cours. */
    position: sharedLocationPositionSchema.optional(),
    /**
     * « Prévenir » (#19204) : chaque destinataire servi qui n'était pas déjà dans le partage
     * remplacé reçoit `location_share_started` — un nom et une durée, jamais une position.
     * Absent ou faux : rien ne part, comme avant. Un serveur d'avant #19204 refuse la clé
     * (`INVALID`) : le client renvoie alors le partage sans elle.
     */
    notifyRecipients: z.boolean().optional(),
    /**
     * « Partager aussi ma batterie — pendant le partage seulement » (#19204) : l'accord de
     * l'émetteur pour la batterie, borné aux destinataires vivants et au terme du partage. La
     * loi de la batterie (`device.battery`, dès Proche, sans blocage) reste le plafond.
     */
    shareBattery: z.boolean().optional(),
    /**
     * La source de `position` (#19557) : absente ⇒ `device`. `manual` exige une position — un point choisi sans
     * point n'a pas de sens ; une liste seule garde la source du partage qu'elle reprend. Un serveur d'avant refuse
     * la clé (`INVALID`) : le client ne propose « Choisir sur la carte » que sur `acceptsManualSource`.
     */
    source: z.enum(SHARED_LOCATION_SOURCES).optional(),
    /**
     * Le `startedAt` du partage que ce démarrage REMPLACE (#20249) : une confirmation « Montrer ta position réelle ? »
     * vaut pour le partage montré. Si le partage servi a démarré autrement depuis (ou s'est arrêté), la passerelle
     * refuse (`STARTED_ELSEWHERE`) sans rien appliquer ; une liste seule, qui ne fait que retirer, le garde. Un
     * serveur d'avant refuse la clé (`INVALID`) : le client ne l'envoie que sur `acceptsExpectedStart`.
     */
    expectedStartedAt: z.string().datetime().optional(),
  })
  .strict()
  .refine((payload) => payload.source !== 'manual' || payload.position !== undefined);
export type SharedLocationStartPayload = z.infer<typeof sharedLocationStartPayloadSchema>;

export const sharedLocationUpdatePayloadSchema = sharedLocationPositionSchema;
export type SharedLocationUpdatePayload = SharedLocationPosition;

export type SharedLocationAck =
  | {
      readonly success: true;
      readonly data: {
        readonly expiresAt: string;
        /**
         * Le dernier démarrage AVEC position (#18580) : ce que la relecture de mon partage sert en
         * {@link SharedLocationOwnSnapshot.startedAt}. ADDITIF : absent d'un serveur antérieur.
         */
        readonly startedAt?: string;
      };
    }
  | { readonly success: false; readonly error: string; readonly code: SharedLocationErrorCode };

export type SharedLocationStopAck =
  | { readonly success: true }
  | { readonly success: false; readonly error: string; readonly code: SharedLocationErrorCode };

/**
 * Ce qu'UN destinataire reçoit : la position à SA précision, le rayon de son flou et
 * le cercle d'où vient l'émetteur POUR LUI. Ni la position exacte d'un flou, ni la
 * précision réelle de l'appareil, ni les autres destinataires ne voyagent à côté.
 *
 * `circle` est ADDITIF (#17966) : le serveur le pose toujours, et il est redit quand
 * le cercle change, même à précision égale. Un client le lit comme optionnel (un
 * serveur antérieur ne le servait pas) et dessine alors un marqueur neutre.
 */
export type SharedLocationChangedEventData = {
  readonly userId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly precision: SharedLocationPrecision;
  readonly radiusMeters: number;
  readonly circle?: SharedLocationCircle;
  readonly updatedAt: string;
  readonly expiresAt: string;
  /**
   * Le début du partage en cours (#19458), redit à chaque remplacement ou prolongation :
   * « Partage pour 1 h » se lit `expiresAt - startedAt`, la fenêtre de CE lecteur. ADDITIF :
   * absent d'un serveur antérieur ou d'un partage rangé avant lui, le libellé se masque.
   *
   * EXACT pour tout lecteur, flouté compris, à la différence de `updatedAt` : `expiresAt`
   * part exact à chacun (le lecteur doit savoir quand le partage s'arrête), et la durée
   * choisie est l'une d'une poignée de valeurs — l'arrondir ne cacherait rien que
   * `expiresAt` ne dise déjà, et fausserait le libellé. Ce que l'arrondi de `updatedAt`
   * brouille, c'est le RYTHME des déplacements, que le début ne porte pas.
   */
  readonly startedAt?: string;
  /** Le mouvement (#19887), à la précision exacte seulement. ADDITIF : absent ⇒ rien d'affiché. */
  readonly motion?: SharedLocationMotion;
  /**
   * « Jusqu'à l'arrivée » (#24706), à la précision exacte seulement : à un lecteur flouté, une heure qui bouge
   * à chaque pas dirait le rythme que la maille cache. `arrivesAt` est daté (la minute entamée compte),
   * `remainingMeters` arrondi à 10 m. ADDITIF : absent ⇒ rien d'affiché.
   */
  readonly arrival?: SharedLocationServedArrival;
};

export type SharedLocationServedArrival = { readonly arrivesAt: string; readonly remainingMeters: number };

/**
 * `reason` (#24976), ADDITIF : `stopped` quand l'émetteur a ARRÊTÉ son partage — l'appareil du
 * lecteur garde alors son dernier point sur la carte, le temps de son cache local. Absent (retrait,
 * fantôme, baisse de cercle, blocage) : le lecteur ne garde rien. Un ancien client l'ignore.
 */
export type SharedLocationEndReason = 'stopped';

export type SharedLocationEndedEventData = { readonly userId: string; readonly reason?: SharedLocationEndReason };

/**
 * L'oubli (#24979) : le lecteur efface ce qu'il tient de `userId` daté de `at` ou avant — le
 * direct, la trace d'un partage arrêté, la réponse « Tu es où ? ». Seul un partage servi APRÈS
 * le fait revenir. Le rattrapage (`GET /relations/locations?include=forgotten`) rend les oublis
 * des 7 derniers jours, pour l'appareil hors ligne au moment du geste.
 */
export type SharedLocationForgottenEventData = { readonly userId: string; readonly at: string };

/** Ce que l'appareil d'un lecteur garde au plus d'une position connue, et la durée d'un oubli au rattrapage. */
export const SHARED_LOCATION_LAST_SEEN_KEPT_SECONDS = 7 * 24 * 60 * 60;

/**
 * Le dernier point d'un Sang qui m'a consenti sa position continue (#19202), tel que
 * l'historique le servirait : la position exacte qu'il a consentie, sa date, son cercle.
 */
export type SharedLocationBloodItem = {
  readonly userId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly accuracy?: number;
  readonly recordedAt: string;
  readonly circle?: SharedLocationCircle;
};

/** Un partage qui me visait, terminé depuis moins d'un jour (#19202) : qui, quand, son cercle — jamais une position. */
export type SharedLocationEndedItem = {
  readonly userId: string;
  readonly endedAt: string;
  readonly circle?: SharedLocationCircle;
};

/**
 * `GET /relations/locations` : les partages servis au lecteur, déjà tronqués. `blood` et
 * `ended` ne sont présents que si `include` les demande (#19202) : un ancien client lit la
 * même réponse qu'avant.
 */
export type SharedLocationSnapshot = {
  readonly items: readonly SharedLocationChangedEventData[];
  readonly blood?: readonly SharedLocationBloodItem[];
  readonly ended?: readonly SharedLocationEndedItem[];
  /** La dernière position connue que « Tu es où ? » a laissée (#23174), sur `include=known` seulement. */
  readonly known?: readonly LocationKnownItem[];
  /**
   * Les oublis des sept derniers jours (#24979), sur `include=forgotten` seulement : le lecteur
   * efface la trace et la réponse « Tu es où ? » de `userId` datées de `at` ou avant. Jamais les
   * partages de `items`, servis par la loi d'aujourd'hui.
   */
  readonly forgotten?: readonly SharedLocationForgottenEventData[];
};

/** `location:share-own-changed` : sans charge — l'appareil relit son partage. */
export type SharedLocationOwnChangedEventData = Readonly<Record<string, never>>;

/**
 * `GET /relations/locations/mine` : MON partage en cours, tel que la passerelle le sert —
 * à qui, à quelle précision et jusqu'à quand pour chacun. Jamais une position : chaque
 * appareil a la sienne. La liste est celle que l'émetteur a choisie, sans filtre de cercle
 * ni de blocage (filtrer trahirait qu'un destinataire a bloqué) ; seules les personnes
 * échues en sortent. Sans partage : `recipients: []` et `expiresAt: null`.
 */
export type SharedLocationOwnRecipient = {
  readonly userId: string;
  readonly precision: SharedLocationPrecision;
  readonly expiresAt: string;
};
export type SharedLocationOwnSnapshot = {
  readonly recipients: readonly SharedLocationOwnRecipient[];
  readonly expiresAt: string | null;
  /** La batterie accompagne-t-elle le partage en cours (#19204) ? Absent d'un serveur antérieur : non. */
  readonly shareBattery?: boolean;
  /**
   * UN SEUL APPAREIL PUBLIE (#18580) : l'instant du dernier démarrage AVEC position, renouvelé par
   * chaque « Partager », gardé par la liste seule. L'appareil dont l'accusé portait un autre
   * `startedAt` sait qu'un autre appareil a partagé après lui, et cesse d'envoyer sa position —
   * sans jamais comparer son horloge à celle de la passerelle. ADDITIF : absent d'un serveur
   * antérieur, l'appareil ne cède pas.
   */
  readonly startedAt?: string;
  /**
   * D'où vient le point du partage en cours (#20087) : `manual`, un point choisi à la main ; `device`, le relevé
   * d'un appareil. Un appareil qui réunit ce partage ne fait jamais passer un destinataire d'un point choisi à sa
   * position réelle sans que l'utilisateur le demande. ADDITIF : absent d'un serveur antérieur (ou sans partage).
   */
  readonly source?: SharedLocationSource;
  /**
   * La passerelle accepte-t-elle un point choisi à la main (`source: 'manual'`, #19557) ? Servi avec ou sans partage
   * en cours : c'est le SEUL signal qu'un client lit pour proposer « Choisir sur la carte ». ADDITIF : absent d'un
   * serveur antérieur, le client garde « Ouvrir les réglages » seul.
   */
  readonly acceptsManualSource?: boolean;
  /**
   * La passerelle accepte-t-elle `position.arrival` (#24706) ? ADDITIF : absent d'un serveur antérieur, le client
   * partage sans l'heure d'arrivée, comme avant.
   */
  readonly acceptsArrival?: boolean;
  /**
   * La passerelle accepte-t-elle `expectedStartedAt` au démarrage (#20249) ? ADDITIF : absent d'un serveur
   * antérieur, le client démarre sans la clé, comme avant.
   */
  readonly acceptsExpectedStart?: boolean;
};

/**
 * « Demander à prolonger » / « Redemander » (#19204) — `POST /api/v1/relations/:userId/location/request`,
 * adressée à l'émetteur. Aucun effet automatique : l'émetteur relance ou prolonge lui-même.
 */
export const sharedLocationRequestPayloadSchema = z.object({ kind: z.enum(SHARED_LOCATION_REQUEST_KINDS) }).strict();
export type SharedLocationRequestPayload = z.infer<typeof sharedLocationRequestPayloadSchema>;

/** `location:share-requested`, à l'émetteur seul : qui demande, quoi, quand — jamais une position. */
export type SharedLocationRequestedEventData = {
  readonly userId: string;
  readonly kind: SharedLocationRequestKind;
  readonly requestedAt: string;
};

/**
 * Le fantôme global de position (#19203) — `PUT /api/v1/me/location/ghost`, hors drapeau Sang :
 * plus personne ne voit ma position, ni par un partage temporaire, ni par la position du Sang.
 */
export const locationGhostPayloadSchema = z.object({ ghost: z.boolean() }).strict();
export type LocationGhostPayload = z.infer<typeof locationGhostPayloadSchema>;

/** L'état réglé : `ghostAt` est la date d'entrée, nulle hors fantôme. */
export type LocationGhostState = { readonly ghost: boolean; readonly ghostAt: string | null };
