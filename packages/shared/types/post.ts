/**
 * Types partagés pour les posts, stories et statuts
 * Utilisés par le gateway, le frontend web et l'app iOS
 */

import type { PostReference, ReferenceAccess } from './post-reference.js';
import type { PersonProfileDecor } from './profile-decor.js';
import type { ReachBreakdown } from './content-reach.js';
import type { MessageSticker } from './message-sticker.js';

// =====================================================
// ENUMS
// =====================================================

export type PostType = 'POST' | 'REEL' | 'STORY' | 'STATUS';

/**
 * Les audiences d'une publication, source UNIQUE de la liste (schéma Prisma
 * `PostVisibility`, schémas Zod du gateway, listes d'écrans d'administration).
 *
 * `ACQUAINTANCES`, `CLOSE` et `BLOOD` (cercles, #13931) se lisent au NIVEAU
 * EFFECTIF de l'auteur avec le lecteur : Connaissance et au-dessus, Proche et
 * au-dessus, Sang seul. `FRIENDS` garde son sens historique « Amis et
 * au-dessus ». Aucune valeur n'est retirée ; un client qui ne connaît pas une
 * valeur servie ne la lit JAMAIS comme `PUBLIC` (décodage fail-closed).
 */
export const POST_VISIBILITIES = [
  'PUBLIC',
  'FRIENDS',
  'COMMUNITY',
  'PRIVATE',
  'EXCEPT',
  'ONLY',
  'ACQUAINTANCES',
  'CLOSE',
  'BLOOD',
] as const;
export type PostVisibility = (typeof POST_VISIBILITIES)[number];

/**
 * Audience par défaut de TOUTE publication — POST, REEL, STORY, STATUS
 * confondus (règle produit 2026-08-23) : on publie public, on restreint
 * ensuite. Le composer expose les six `PostVisibility` avant l'envoi et
 * l'édition permet de resserrer après coup ; ce qui est fixé ici, c'est
 * uniquement la case cochée à l'ouverture.
 *
 * Source unique : les clients qui laissent `visibility` absent (web
 * `storyService.createStory`, optimiste `useCreateStoryMutation`, composer
 * story) DOIVENT lire cette constante — un défaut recopié en littéral est
 * exactement ce qui avait laissé les stories web à `FRIENDS` pendant que les
 * posts et les réels naissaient publics.
 */
export const DEFAULT_PUBLICATION_VISIBILITY = 'PUBLIC' as const satisfies PostVisibility;

// =====================================================
// TRACKING LINKS (parité avec Message — metadata.trackingLinks)
// =====================================================

/**
 * Mapping `{ url, token }` d'une URL brute détectée dans le contenu vers son
 * lien tracé `/l/<token>`. Identique au mécanisme des messages : le client rend
 * le lien (texte + façade vidéo) vers `/l/<token>` SANS réécrire l'URL d'origine
 * (l'aperçu vidéo et l'URL lisible sont préservés).
 * @see schema.prisma Post.metadata / PostComment.metadata
 */
export interface ContentTrackingLink {
  readonly url: string;
  readonly token: string;
}

/**
 * LE MÉDIA DU POST QU'UN COMMENTAIRE CITE (#6578) — l'instantané FIGÉ, et RIEN
 * d'autre.
 *
 * Voie `metadata.quotedPostMedia`, AUCUNE colonne — même arbitrage porteur que
 * #6123/#6164 (voie C hybride). Ce qui est gravé ne peut jamais devenir un
 * secret : l'ancre du saut et la NATURE du média. **Tout ce qui DÉCRIT le média
 * — vignette, `fileUrl`, nom, taille, DURÉE, légende, alt — est RELU à chaque
 * service** et voyage à côté, en `quotedMedia`. Figer l'un d'eux ici
 * survivrait à la suppression du média et à une légende retirée.
 *
 * La liste complète de ce qui est révocable vit avec la garde d'écriture, dans
 * `services/gateway/src/services/posts/quotedPostMediaSnapshot.ts`.
 *
 * `undefined` ⇒ le commentaire parle du POST, pas d'un média en particulier.
 * Aucun commentaire existant ne change de rendu.
 */
export interface QuotedPostMediaRef {
  /** L'ancre du saut — `PostMedia.id`, TOUJOURS un média du post commenté. */
  readonly postMediaId: string;
  /** La NATURE du média, dérivée du MIME côté serveur — jamais déclarée par le client. */
  readonly kind: 'image' | 'video' | 'audio' | 'location' | 'file';
}

/**
 * Métadonnées structurées libres d'un post/commentaire (parité Message.metadata).
 * `trackingLinks` est rempli automatiquement à la création quand le contenu
 * contient des URLs brutes.
 */
export interface PostMetadata {
  readonly trackingLinks?: readonly ContentTrackingLink[];
  /** Le média du post que CE commentaire cite (#6578) — cf. {@link QuotedPostMediaRef}. */
  readonly quotedPostMedia?: QuotedPostMediaRef;
  readonly [key: string]: unknown;
}

// =====================================================
// CORE INTERFACES
// =====================================================

export interface PostAuthor {
  readonly id: string;
  readonly username: string;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
  /**
   * Présence — servie UNIQUEMENT sur le chemin stories (`storyAuthorSelect`
   * gateway) pour que l'interstitiel d'identité du viewer résolve l'état de
   * présence au moment du switch de groupe. Absent des payloads posts/feed.
   */
  readonly isOnline?: boolean;
  readonly lastActiveAt?: Date | string | null;
  /** Le contour d'avatar équipé (#10945) ; absent sans contour. */
  readonly profileDecor?: PersonProfileDecor;
}

export interface PostMedia {
  readonly id: string;
  readonly fileName?: string;
  readonly originalName?: string;
  readonly mimeType: string;
  readonly fileSize?: number;
  readonly fileUrl: string;
  readonly thumbnailUrl?: string | null;
  readonly width?: number | null;
  readonly height?: number | null;
  readonly duration?: number | null;
  /** Nature d'un audio (#21810) : `voice` | `file` | `talkie` ; absente ⇒ une onde. */
  readonly audioKind?: string | null;
  readonly order: number;
  readonly caption?: string | null;
  readonly alt?: string | null;
  /**
   * Langue SOURCE de `alt` et carte de ses traductions (#6737, suite de la
   * décision produit #6534) — même forme que `Post.translations`
   * (`{ [lang]: { text, translationModel, confidenceScore?, createdAt,
   * updatedAt? } }`, voir `media-caption-translation.ts`). `null`/absent tant
   * que `alt` est vide ou n'a pas encore été traduit. `altTranslations` reste
   * `unknown` ici : la résolution du Prisme passe par
   * `resolvePrismTranslation()`/`buildPostTranslationRecord()`
   * (`@meeshy/shared/utils/conversation-helpers`), jamais par une lecture
   * directe de cette carte.
   */
  readonly altLanguage?: string | null;
  readonly altTranslations?: unknown;
}

export interface PostComment {
  readonly id: string;
  readonly postId?: string;
  readonly authorId?: string;
  readonly parentId?: string | null;
  readonly content: string;
  readonly originalLanguage?: string | null;
  readonly translations?: unknown;
  /** Métadonnées structurées — porte `trackingLinks` (cf. {@link PostMetadata}). */
  readonly metadata?: PostMetadata | null;
  /** Copie hissée top-level de `metadata.trackingLinks` sur le payload socket. */
  readonly trackingLinks?: readonly ContentTrackingLink[];
  /**
   * Copie hissée top-level de `metadata.quotedPostMedia` (#6578) — l'ancre
   * FIGÉE, servie sur les QUATRE surfaces (liste, réponses, création, écho
   * socket). Elle survit à la disparition du média : un média cité supprimé ou
   * détaché dit « une photo » et rien de plus.
   */
  readonly quotedPostMedia?: QuotedPostMediaRef;
  /**
   * Le média cité, RELU à chaque service (#6578) — la moitié RÉVOCABLE de la
   * citation. Absent quand le média n'existe plus, ou quand il a quitté le post
   * commenté (fail-closed : une garde d'écriture ne dit rien des lignes écrites
   * avant elle). Même forme que `PostMedia` d'un post, donc même décodeur.
   */
  readonly quotedMedia?: PostMedia | null;
  /**
   * Le sticker du commentaire (#9080, #23325) — la MÊME forme que celui d'un
   * message (`MessageSticker`), hissé de `metadata.sticker` sur les quatre
   * surfaces (liste, réponses, création, écho socket). Un commentaire est du
   * texte seul, un sticker seul, ou un sticker + texte : `content` peut donc
   * être vide. Porté par RÉFÉRENCE (`ref`), il n'a aucun média joint ; un
   * ancien client lit son glyphe hérité `emoji`.
   */
  readonly sticker?: MessageSticker;
  readonly likeCount: number;
  readonly replyCount: number;
  readonly reactionSummary?: Record<string, number> | null;
  readonly currentUserReactions?: readonly string[];
  readonly isLikedByMe?: boolean;
  readonly isEdited?: boolean;
  /**
   * Effets visuels du commentaire (bitmask partagé avec les messages —
   * cf. message-effect-flags.ts : GLOW/PULSE/RAINBOW/SPARKLE bits 16-23).
   * Le champ voyageait déjà dans les payloads runtime mais était invisible
   * du contrat TS (risque de strip par un schéma de réponse Fastify).
   */
  readonly effectFlags?: number;
  readonly deletedAt?: string | Date | null;
  readonly createdAt: string | Date;
  readonly author?: PostAuthor;
  /**
   * Média unique attaché au commentaire (image/vidéo/audio). Réutilise le modèle
   * {@link PostMedia} via le FK `commentId`. Un commentaire ne porte qu'un seul
   * média ; la relation reste un tableau pour cohérence avec le pipeline posts.
   */
  readonly media?: readonly PostMedia[];
  /**
   * Les premières réponses de cette racine, jointes à la page quand le client la demande par
   * `GET /posts/:postId/comments?replies=N` (#26655). Absent : non demandé, aucune réponse, ou
   * passerelle qui ne les joint pas — la route des réponses fait alors foi.
   */
  readonly repliesPreview?: CommentRepliesPreview;
}

export interface CommentRepliesPreview {
  readonly items: readonly PostComment[];
  readonly hasMore: boolean;
  /** La suite : se passe tel quel en `cursor` à `GET /posts/:postId/comments/:commentId/replies`. */
  readonly nextCursor: string | null;
}

export interface Post {
  readonly id: string;
  readonly authorId: string;
  readonly type: PostType;
  readonly visibility: PostVisibility;
  /**
   * La liste d'audience (`ONLY` : les visés ; `EXCEPT` : les exclus). Servie à
   * l'AUTEUR de la publication seulement — absente pour tout autre lecteur,
   * et pour l'auteur d'une republication, qui l'hérite de sa source (#7407).
   */
  readonly visibilityUserIds?: readonly string[];
  readonly content?: string | null;
  readonly originalLanguage?: string | null;
  readonly translations?: unknown;
  /**
   * Métadonnées structurées (parité Message.metadata) — porte notamment
   * `trackingLinks: [{ url, token }]` pour rendre les URLs brutes du contenu
   * cliquables/tracées vers `/l/<token>` sans réécrire l'URL d'origine.
   */
  readonly metadata?: PostMetadata | null;
  /**
   * Copie hissée top-level de `metadata.trackingLinks` sur les payloads socket
   * (`post:created`/`story:created`/`status:created`), miroir exact du hoist
   * `trackingLinks` des messages. Les réponses REST exposent `metadata`.
   */
  readonly trackingLinks?: readonly ContentTrackingLink[];
  readonly communityId?: string | null;
  readonly moodEmoji?: string | null;
  readonly audioUrl?: string | null;
  readonly audioDuration?: number | null;
  readonly storyEffects?: unknown;
  readonly reactionSummary?: Record<string, number> | null;
  readonly reactionCount?: number;
  readonly currentUserReactions?: readonly string[];
  readonly isLikedByMe?: boolean;
  /** La publication est dans les favoris du LECTEUR (cf. `postViewerStateSchema`). */
  readonly isBookmarkedByMe?: boolean;
  /** Le LECTEUR l'a republiée (cf. `postViewerStateSchema`). */
  readonly isRepostedByMe?: boolean;
  /**
   * Une vue du LECTEUR est enregistrée (#21166, cf. `postViewerStateSchema`).
   * Absent = inconnu (ancienne passerelle, liste qui ne le calcule pas), jamais « pas vue ».
   */
  readonly isViewedByMe?: boolean;
  /**
   * Les points que CE post a rapportés au LECTEUR (#9569) : sa publication
   * s'il en est l'auteur, ses réactions, commentaires, republications, signets,
   * vues de story — la somme de ce qui lui a réellement été crédité. Servi sur
   * les LECTURES (fil, listes, détail, stories) à un lecteur connecté ; absent
   * pour un lecteur sans compte, d'un ancien serveur et des réponses d'écriture
   * — absent veut dire « garde ce que tu sais », jamais zéro. Après un geste,
   * la nouvelle valeur arrive par `engagement:post-updated`
   * (`PostEngagementSnapshot`), adressé au lecteur seul. Elle peut BAISSER :
   * retirer un contenu reprend ses points ; `keptViewerPoints` dit laquelle de
   * deux valeurs garder.
   */
  readonly viewerPoints?: number;
  readonly bookmarkedAt?: string | Date | null;
  readonly likeCount: number;
  readonly commentCount: number;
  readonly repostCount: number;
  readonly viewCount: number;
  /**
   * Part ANONYME de `viewCount` / `impressionCount` (#10483) — lecteurs sans
   * compte. Les totaux l'incluent déjà. Absent d'un ancien serveur, `null` sur
   * un post antérieur à la colonne : à lire comme 0.
   */
  readonly anonymousViewCount?: number | null;
  readonly anonymousImpressionCount?: number | null;
  /**
   * Vues UNIQUES par jeton (#10483) : `viewCount` compte CHAQUE ouverture, ce
   * champ une fois par lecteur (compte ou anonyme), `anonymousUniqueViewCount`
   * en est la part anonyme. Servis, pas encore affichés. Absents d'un ancien
   * serveur, `null` sur un post antérieur : à lire comme 0.
   */
  readonly uniqueViewCount?: number | null;
  readonly anonymousUniqueViewCount?: number | null;
  /**
   * Ventilations de la portée (#10483, `@meeshy/shared/types/content-reach`) :
   * engagements d'ouverture (tap d'un listing) par origine, vues comptées par
   * provenance, vues de listing par origine. Absents d'un ancien serveur ou
   * d'un post qui n'en a jamais reçu : à lire comme vides.
   */
  readonly openCountByOrigin?: ReachBreakdown | null;
  readonly viewCountByProvenance?: ReachBreakdown | null;
  readonly listingViewCountByOrigin?: ReachBreakdown | null;
  readonly bookmarkCount: number;
  readonly shareCount: number;
  readonly isPinned: boolean;
  readonly isEdited: boolean;
  /**
   * Horodatage de la dernière édition de CONTENU (texte / storyEffects /
   * médias) — distinct de `updatedAt` qui bouge sur chaque écriture
   * (compteurs inclus). null/absent = jamais édité en contenu. Les clients
   * s'en servent pour céder la garde « viewed monotone » après une édition
   * de story (reset d'engagement).
   */
  readonly contentEditedAt?: string | Date | null;
  readonly deletedAt?: string | Date | null;
  readonly isQuote?: boolean;
  readonly repostOfId?: string | null;
  /**
   * La RACINE de la chaîne de reposts, hydratée par le serveur
   * (`PostService.repostPost` : `original.originalRepostOfId ?? original.repostOfId
   * ?? original.id`) et servie par `postInclude`. `repostOfId` ne nomme que le
   * maillon PRÉCÉDENT — un cran, pas la source.
   *
   * Le champ voyageait déjà dans les charges utiles sans figurer au contrat :
   * les clients ne pouvaient donc pas replier une chaîne sur sa racine
   * (`repostTargetId`, `utils/repost-target.ts`).
   */
  readonly originalRepostOfId?: string | null;
  /**
   * Ce post est la COPIE d'une source éphémère (`PostService.repostPost` en a
   * recopié les médias et la scène) — vrai même après que `detachReposts` a
   * effacé `repostOfId`. Servi seulement quand il est vrai, jamais avec
   * l'identifiant de l'auteur d'origine (`copyMarker.ts`) : absent vaut faux.
   */
  readonly copiesEphemeralSource?: boolean;
  readonly expiresAt?: string | Date | null;
  readonly createdAt: string | Date;
  readonly updatedAt: string | Date;
  readonly author?: PostAuthor;
  readonly media?: readonly PostMedia[];
  readonly comments?: readonly PostComment[];
  readonly repostOf?: Partial<Post> | null;
  /**
   * Les personnes que ce post nomme, avec leur mode d'affichage — `postMentions`
   * (relation Prisma) aplati et RÉSOLU par le serveur sous ce nom exposé
   * (`withMentions`, `services/gateway/src/services/posts/postReferences.ts`).
   * `PostContentText` ne linkifie que les `@handle` qui y figurent.
   */
  readonly mentions?: readonly PostReference[];
  /**
   * Le droit du LECTEUR d'ouvrir ce contenu expiré parce qu'il y est
   * référencé — déclaré par le serveur (`resolveReferenceAccess`), jamais
   * recalculé depuis `expiresAt` côté client.
   */
  readonly referenceAccess?: ReferenceAccess;
}

export interface PostView {
  readonly id: string;
  readonly postId: string;
  readonly userId: string;
  readonly duration?: number | null;
  readonly createdAt: string | Date;
  readonly user?: PostAuthor;
}

// =====================================================
// EVENT DATA INTERFACES (Socket.IO payloads)
// =====================================================

export interface PostCreatedEventData {
  readonly post: Post;
  /**
   * Echoed back from the createPost request's `X-Client-Mutation-Id` header so
   * an offline author can reconcile its optimistic temp post (keyed by the cmid)
   * with the authoritative server post on the `post:created` broadcast, instead
   * of rendering a duplicate (U1). Absent for posts created without a cmid.
   */
  readonly clientMutationId?: string;
}

export interface PostUpdatedEventData {
  readonly post: Post;
}

export interface PostDeletedEventData {
  readonly postId: string;
  readonly authorId: string;
}

export interface PostLikedEventData {
  readonly postId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
  readonly reactionSummary: Record<string, number>;
}

export interface PostUnlikedEventData {
  readonly postId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
  readonly reactionSummary: Record<string, number>;
}

export interface PostRepostedEventData {
  readonly originalPostId: string;
  readonly repost: Post;
}

export interface PostBookmarkedEventData {
  readonly postId: string;
  readonly bookmarked: boolean;
  /**
   * Absolute bookmark count AFTER the mutation — broadcast so the feed, reel
   * viewer and post detail reconcile the displayed count without a reload
   * (mirrors `likeCount` on {@link PostLikedEventData}). The bookmark event is
   * personal (emitted only to the acting user's sockets via `emitToUser`).
   */
  readonly bookmarkCount: number;
}

export interface StoryCreatedEventData {
  readonly story: Post;
  /**
   * Parité U1 avec {@link PostCreatedEventData} — échoué depuis
   * `X-Client-Mutation-Id` sur `POST /posts` (type STORY).
   *
   * **Posé EN AVANCE d'un lecteur — mesuré le 2026-08-25, aucun client ne le
   * lit encore.** iOS décode `story:created` en `SocketStoryCreatedData`
   * (`MeeshySDK/Sockets/SocialSocketManager.swift`), qui ne déclare pas ce
   * champ et dont le sujet Combine ne porte que l'`APIPost` ; le web n'a
   * AUCUNE occurrence de `clientMutationId` ; Android le déclare
   * (`SocketEvents.kt`) sans le consommer. La réconciliation d'un item
   * optimiste par cmid, telle que `PostCreatedEventData` la sert déjà pour
   * POST et REEL, reste donc à CÂBLER côté clients.
   *
   * Ne pas relire ce champ comme une preuve que la réconciliation marche :
   * ce qu'un serveur TRANSPORTE et ce qu'un client SERT sont deux questions.
   * Absent pour une story créée sans cmid.
   */
  readonly clientMutationId?: string;
}

export interface StoryUpdatedEventData {
  readonly story: Post;
  /**
   * true when the edit was a CONTENT edit that wiped the story's engagement
   * (views, reactions, impressions) server-side — clients must mark the story
   * unseen again for every viewer. Absent/false on metadata-only updates
   * (visibility changes). The publication date (createdAt) never moves.
   */
  readonly engagementReset?: boolean;
}

export interface StoryDeletedEventData {
  readonly storyId: string;
  readonly authorId: string;
}

/**
 * `story:viewed` — **L'AUTEUR SUIT SON COMPTEUR, ET LA CHARGE NE NOMME
 * PERSONNE** (#20443).
 *
 * Cette charge était la plus NOMINATIVE des huit familles d'activité : là où
 * les sept autres ne portent qu'un `userId`, elle nommait le viewer par son id
 * **et son pseudo**. Elle le faisait sous la loi du **BLOCAGE** (#20429), quand
 * sa jumelle DURABLE — la liste « Vu par » servie au même auteur — ne nomme
 * un viewer que si le niveau effectif de la paire atteint `views.identity`
 * (Communauté), et agrège tous les autres dans `publicViewCount`
 * (`services/gateway/src/services/posts/namedViewers.ts`). Le direct était donc
 * strictement plus FAIBLE que le durable, sur sa charge la plus exposée : un
 * viewer PUBLIC, sans aucune relation avec l'auteur, était anonyme sur le REST
 * et nommé sur le fil.
 *
 * **Le choix n'est pas d'aligner la garde, c'est de retirer la donnée.** Mesuré
 * le 2026-11-22 sur les trois clients : AUCUN ne lit ces deux champs — le web
 * les refuse jusque dans son type de garde (`isStoryViewedEvent` n'exige que
 * `storyId` et `viewCount`), iOS lit `storyId`/`viewCount`
 * (`StoryViewModel+TrayRules.applyViewed`, `PublicationViewersSheet`), et
 * Android, qui s'y ABONNE bien (`SocialSocketManager.kt` route l'événement vers
 * `_storyViewed`), ne lit que `storyId` et `viewCount` dans son unique
 * collecteur (`StoriesViewModel.kt:173`) — son `SocketStoryViewedData`
 * (`core/model/.../SocketEvents.kt:751`) ne DÉCLARE même pas
 * `viewerUsername`. Servir
 * une identité sous une loi de cercles aurait coûté une lecture `pairAccess`
 * par auteur distinct du lot, sur le chemin le plus chaud du social, pour
 * alimenter un champ que personne n'affiche. Précédent exact : #14319, « une
 * traduction en clair n'a rien à faire dans une charge que personne
 * n'affiche ».
 *
 * **Ce que cette troisième jambe ne dit PAS, parce qu'un premier jet le disait
 * et que c'était surévalué** (relevé par l'audit adversarial du lot) : elle
 * n'« élargit » pas la fenêtre de réordonnancement de #20414 à un degré qui
 * pèse dans la décision. Cette fenêtre PRÉEXISTE et elle est déjà large —
 * `applyViews` appelle la diffusion DANS sa boucle, et chaque appel fait déjà
 * `getPostById`, que son propre doc-comment décrit comme « la lecture LOURDE
 * du détail ». Une lecture `pairAccess` de plus est marginale devant celles-là.
 * Le coût réel est un coût de DÉBIT, pas d'ordonnancement, et la décision tient
 * sur ses deux autres jambes — aucun lecteur mesuré, et le précédent #14319.
 * Publier une justification plus forte que ce qu'elle mesure est la faute du
 * cycle 221, et elle se paie en confiance sur les cycles où la mesure dit vrai.
 *
 * **Les deux clés RESTENT, et portent la chaîne vide — c'est la
 * rétrocompatibilité (#9223), pas une hésitation.** DEUX clients déployés
 * exigent la PRÉSENCE de `viewerId`, chacun par sa propre mécanique : iOS le
 * déclare `String` non optionnel
 * (`packages/MeeshySDK/Sources/MeeshySDK/Sockets/SocialSocketEvents.swift`), et
 * Android le déclare `String` SANS DÉFAUT, donc requis par
 * kotlinx.serialization (`MissingFieldException`). Les omettre ferait échouer
 * le décodage de l'événement ENTIER sur ces deux clients, et emporterait
 * `viewCount` — le seul champ qu'ils lisent. Ne pas LIRE un champ et ne pas
 * EXIGER sa présence sont deux propriétés distinctes : c'est la seconde qui
 * interdit la bascule sèche. Le type LITTÉRAL `''` encode les deux
 * moitiés de la décision d'un coup : aucune identité ne peut y être écrite
 * (`TS2322`), et aucune clé ne peut être omise (`TS2345`, le champ étant
 * requis). Leur RETRAIT est un lot d'après : clients rendus tolérants, versions
 * déployées mesurées, puis clés retirées — jamais de bascule sèche (#20453).
 *
 * **Aucune constante ne double ce type, et c'est une décision.** Un premier jet
 * exportait un `ANONYMOUS_STORY_VIEWER` que les producteurs répandaient ; le
 * cliquet d'exports de `__tests__/types/post.test.ts` l'a fait tomber, et il
 * avait raison. Ce module est presque entièrement du type effacé à la
 * compilation : une valeur d'exécution y transforme un import de TYPE en import
 * de CODE, et n'a droit d'exister que si elle garde quelque chose que le type
 * ne peut pas garder. Ici le type garde TOUT — `''` interdit l'identité comme
 * l'omission — donc la constante ne faisait que nommer ce que le compilateur
 * imposait déjà. Les deux champs s'écrivent en clair au site d'émission.
 *
 * **La PORTÉE de ce cliquet, parce qu'un cliquet dont la portée n'est pas
 * écrite se lit comme une garde complète** (mesuré par l'audit du lot) :
 *
 * - Il porte sur le `src/` de PRODUCTION de la passerelle, par son `tsc`
 *   bloquant — et sur rien d'autre. `services/gateway/tsconfig.json` exclut
 *   `__tests__`, et `jest.config.json` amnistie `2322` et `2345` dans
 *   `ignoreCodes` : ce sont EXACTEMENT les deux codes ci-dessus. **Aucun
 *   fichier de test n'est tenu par ce type**, et c'est là que deux harnais
 *   avaient survécu en attestant le contrat mort.
 * - Un `as any` sur l'argument remis au diffuseur passe le compilateur.
 *   `sweepErasingEmitArgumentCasts` ne garde que les arguments de `.emit(`,
 *   pas ceux d'une méthode de diffusion. Ce qui le retient est un témoin de
 *   COMPORTEMENT (« ni l'id ni le pseudo ne partent », harnais de route), pas
 *   un type — donc le témoin, pas le cliquet, est ce qui tient ce trou.
 *
 * Le gate de SÉPARATION de #20429 reste en place et n'est pas touché ici : la
 * raison qui l'a motivé (une charge nominative) a disparu, mais le MOMENT d'un
 * compteur qui bouge est lui-même un signal d'activité — c'est la définition
 * même des huit familles — et une personne bloquée ne doit pas faire bouger le
 * compteur que l'auteur regarde.
 */
export interface StoryViewedEventData {
  readonly storyId: string;
  /** Toujours `''` : le type EST la décision, il n'y a rien d'autre à écrire. */
  readonly viewerId: '';
  /** Toujours `''` : le type EST la décision, il n'y a rien d'autre à écrire. */
  readonly viewerUsername: '';
  readonly viewCount: number;
}

/**
 * Réaction posée sur une story.
 *
 * `likeCount` / `reactionSummary` sont l'état ABSOLU du post APRÈS le geste —
 * mêmes champs, même rôle et même garantie que sur {@link PostLikedEventData}.
 * Ils ne sont pas décoratifs : un payload qui ne porte qu'`emoji` + `userId`
 * n'autorise qu'un comptage en `±1`, qui n'est ni idempotent sous double
 * livraison ni rattrapable après un événement manqué. Avec l'absolu, un
 * consommateur écrit la valeur reçue et converge quoi qu'il ait raté.
 */
export interface StoryReactedEventData {
  readonly storyId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
  readonly reactionSummary: Record<string, number>;
}

/**
 * Réaction RETIRÉE d'une story.
 *
 * `emoji` est la réaction réellement retirée — jamais une valeur par défaut.
 * L'émetteur ne la connaît qu'en la lisant AVANT la suppression de la ligne
 * `PostReaction` ; s'il ne la connaît pas, il n'a rien à annoncer et n'émet
 * pas. Les clients s'en servent pour retirer la puce correspondante de la
 * réaction du lecteur, geste qu'un emoji faux rend silencieusement inopérant.
 */
export interface StoryUnreactedEventData {
  readonly storyId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
  readonly reactionSummary: Record<string, number>;
}

export interface StatusCreatedEventData {
  readonly status: Post;
  /**
   * Parité U1 avec {@link PostCreatedEventData} — échoué depuis
   * `X-Client-Mutation-Id` sur `POST /posts` (type STATUS).
   *
   * **Posé EN AVANCE d'un lecteur** — même mesure que
   * {@link StoryCreatedEventData.clientMutationId} : `SocketStatusCreatedData`
   * (iOS) ne le déclare pas, le web ne connaît pas le champ, Android le
   * déclare sans le lire. Trois doc-comments clients affirment encore que
   * « le gateway n'échoue pas de cmid pour les statuts » — c'est désormais
   * faux SERVEUR et toujours vrai CLIENT ; le câblage est une dette ouverte.
   * Absent pour un status créé sans cmid.
   */
  readonly clientMutationId?: string;
}

export interface StatusUpdatedEventData {
  readonly status: Post;
}

export interface StatusDeletedEventData {
  readonly statusId: string;
  readonly authorId: string;
}

/** Jumeau STATUS de {@link StoryReactedEventData} — mêmes invariants. */
export interface StatusReactedEventData {
  readonly statusId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
  readonly reactionSummary: Record<string, number>;
}

/** Jumeau STATUS de {@link StoryUnreactedEventData} — mêmes invariants. */
export interface StatusUnreactedEventData {
  readonly statusId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
  readonly reactionSummary: Record<string, number>;
}

export interface CommentAddedEventData {
  readonly postId: string;
  readonly comment: PostComment;
  readonly commentCount: number;
  /**
   * cmid du POST créateur (header `X-Client-Mutation-Id`), ré-émis dans
   * l'écho pour que l'ÉMETTEUR réconcilie sa ligne optimiste (insérée sous
   * cet id local) au lieu d'en insérer une seconde sous l'id serveur.
   * Absent pour les clients legacy qui n'envoient pas de cmid.
   */
  readonly clientMutationId?: string;
}

export interface CommentUpdatedEventData {
  readonly postId: string;
  readonly comment: PostComment;
}

export interface CommentDeletedEventData {
  readonly postId: string;
  readonly commentId: string;
  /**
   * Le fil ENTIER retiré — la cible et tous ses descendants — car supprimer un
   * commentaire soft-delete tout son sous-arbre de réponses côté serveur.
   * Toujours non vide et toujours préfixé par `commentId` quand il est présent.
   *
   * Optionnel pour rester additif : les clients qui ne le lisent pas encore
   * gardent le comportement d'avant (retirer la seule cible). Un client qui le
   * lit DOIT se replier sur `[commentId]` quand il est absent — le rejeu
   * idempotent d'une suppression ne peut plus reconstruire le sous-arbre.
   */
  readonly deletedCommentIds?: readonly string[];
  /**
   * Le parent DIRECT de la cible, ou `null` si la cible était un commentaire
   * racine — c'est-à-dire l'unique ligne dont le `replyCount` bouge côté
   * serveur (`PostCommentService.deleteComment` : « Only the direct parent's
   * replyCount moves »). Sans lui, un client ne peut pas refléter ce
   * décrément : la cible qu'il faudrait interroger pour en déduire le parent
   * n'est en cache QUE si le fil était déplié — or l'affordance « N réponses »
   * ne s'affiche justement que replié.
   *
   * Optionnel, et ABSENT (jamais `null`) sur le rejeu idempotent du DELETE :
   * la suppression a déjà eu lieu, son décrément aussi. C'est cette absence
   * qui rend le miroir client idempotent — un client DOIT ne rien décrémenter
   * quand la clé manque, jamais deviner le parent depuis son cache.
   */
  readonly parentId?: string | null;
  readonly commentCount: number;
}

export interface CommentLikedEventData {
  readonly postId: string;
  readonly commentId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
}

/**
 * Jumelle DESCENDANTE de {@link CommentLikedEventData} — même forme, même
 * garantie. `likeCount` est le total ABSOLU du commentaire APRÈS retrait, pas
 * un décrément : un client écrit la valeur reçue, ce qui rend l'événement
 * idempotent sous double livraison et rattrapable après un manqué, exactement
 * comme la montante.
 *
 * Le couple calque `post:liked` / `post:unliked`. Sans la descendante, le
 * compteur d'un commentaire ne savait que MONTER en direct : la pose diffusait,
 * le retrait ne diffusait rien.
 */
export interface CommentUnlikedEventData {
  readonly postId: string;
  readonly commentId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly likeCount: number;
}

export interface PostTranslationUpdatedEventData {
  readonly postId: string;
  readonly language: string;
  readonly translation: {
    readonly text: string;
    readonly translationModel: string;
    readonly confidenceScore?: number;
    readonly createdAt: string;
  };
}

export interface CommentTranslationUpdatedEventData {
  readonly postId: string;
  readonly commentId: string;
  readonly language: string;
  readonly translation: {
    readonly text: string;
    readonly translationModel: string;
    readonly confidenceScore?: number;
    readonly createdAt: string;
  };
}

/**
 * Émis (`comment:media-updated`) quand le pipeline audio d'un média de commentaire
 * a produit une transcription ou des traductions. Le client remplace le commentaire
 * en cache par cette version enrichie (média transcrit/traduit).
 */
export interface CommentMediaUpdatedEventData {
  readonly postId: string;
  readonly commentId: string;
  readonly comment: PostComment;
}

/**
 * Émis (`media:caption-translation-updated`) quand le pipeline ZMQ a traduit
 * la LÉGENDE (`PostMedia.caption`) d'un média — post OU commentaire (#6280).
 * DISTINCT de `PostTranslationUpdatedEventData` (traduit `Post.content`, pas
 * la légende d'un média du carrousel) et de `CommentMediaUpdatedEventData`
 * (recharge le commentaire ENTIER pour une transcription audio prête).
 * `commentId` est absent quand le média appartient directement à un post.
 */
export interface MediaCaptionTranslationUpdatedEventData {
  readonly mediaId: string;
  readonly postId: string;
  readonly commentId?: string;
  readonly language: string;
  readonly translation: {
    readonly text: string;
    readonly translationModel: string;
    readonly confidenceScore?: number;
    readonly createdAt: string;
  };
}

/**
 * Émis (`media:alt-translation-updated`) quand le pipeline ZMQ a traduit le
 * texte ALTERNATIF d'accessibilité (`PostMedia.alt`) d'un média — post OU
 * commentaire (#6737, suite de la décision #6534). Jumelle exacte de
 * `MediaCaptionTranslationUpdatedEventData`, sur un champ DISTINCT : `alt`
 * décrit le média pour un lecteur d'écran, `caption` est une légende
 * éditoriale — les deux se traduisent indépendamment.
 */
export interface MediaAltTranslationUpdatedEventData {
  readonly mediaId: string;
  readonly postId: string;
  readonly commentId?: string;
  readonly language: string;
  readonly translation: {
    readonly text: string;
    readonly translationModel: string;
    readonly confidenceScore?: number;
    readonly createdAt: string;
  };
}

export interface CommentReactionAggregation {
  readonly emoji: string;
  readonly count: number;
  readonly userIds: string[];
  readonly hasCurrentUser: boolean;
}

export interface CommentReactionUpdateEventData {
  readonly commentId: string;
  readonly postId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly action: 'add' | 'remove';
  readonly aggregation: CommentReactionAggregation;
  readonly timestamp: Date | string;
}

export interface CommentReactionSyncEventData {
  readonly commentId: string;
  /**
   * Owning post id. Required so a client can locate the comment in the
   * post-scoped comment caches (`comments(postId)` → both the top-level list
   * and any `replies` sub-caches). The comment id alone is NOT a cache key.
   */
  readonly postId: string;
  readonly reactions: readonly CommentReactionAggregation[];
  readonly totalCount: number;
  readonly userReactions: readonly string[];
}

// =====================================================
// POST REACTION EVENT DATA (Phase 3 — privacy-trimmed)
// NO userIds, NO hasCurrentUser (count only)
// =====================================================

export interface PostReactionAggregation {
  readonly emoji: string;
  readonly count: number;
}

export interface PostReactionUpdateEventData {
  readonly postId: string;
  readonly userId: string;
  readonly emoji: string;
  readonly action: 'add' | 'remove';
  readonly aggregation: PostReactionAggregation;
  readonly timestamp: Date | string;
}

export interface PostReactionSyncEventData {
  readonly postId: string;
  readonly reactions: readonly PostReactionAggregation[];
  readonly totalCount: number;
  readonly userReactions: readonly string[];
}

export interface PostReactionAddData {
  readonly postId: string;
  readonly emoji: string;
}

export interface PostReactionRemoveData {
  readonly postId: string;
  readonly emoji: string;
}
