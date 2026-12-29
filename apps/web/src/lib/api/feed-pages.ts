import type { AuthoredSurface } from '@/lib/people/authored-identity-refs';
import type { IdentityRefPort } from '@/lib/people/identity-ref-read';
import type { ServedListing } from '@/lib/telemetry/served-listing';
import { httpTransport } from './client';
import type { ApiResult, HttpRequest, HttpTransport } from './http';
import type { PostComment } from './publication-comments';
import type { InfiniteData } from '@tanstack/react-query';
import type { Attachment, ImageVariant, MediaRendition } from '@meeshy/shared/types/attachment';
import type { PostVisibility } from '@meeshy/shared/types/post';

/**
 * LE VOCABULAIRE DU FIL DES PUBLICATIONS (#5893) — la forme EXACTE que
 * `GET social.posts?scope=home` sert (`postInclude`,
 * `services/gateway/src/services/posts/postIncludes.ts:367-374`), réduite à
 * ce que `FeedPostCard` (v3.1) LIT — voir § 3.1 de la spécification pour la
 * liste complète des champs retenus et de ceux laissés de côté (menu,
 * transcription, réactions du lecteur autres que `isLikedByMe`…).
 *
 * FONCTION DE MODULE, jamais une projection locale : les champs viennent
 * directement de la forme du wire, aucun renommage (`sender` → `author` etc.)
 * — la leçon du Prisme (CLAUDE.md, cycles 118-120) est qu'une projection qui
 * ne rougit jamais dérive en silence dès que la passerelle ajoute un champ.
 */
/**
 * `null` N'EST PAS `undefined`, ET C'EST LA PASSERELLE QUI TRANCHE (défaut
 * BLOQUANT relevé en revue-correction #5893, mesuré sur
 * `gate.staging.meeshy.me` le 2026-09-13).
 *
 * Prisma sérialise une colonne OPTIONNELLE en `null`, jamais en clé absente :
 * `User.avatar String?`, `PostMedia.{width,height,thumbnailUrl,thumbHash,
 * duration,caption,alt} String?/Int?` (`schema.prisma:3585-3620`) partent
 * TOUS en `null` sur le fil. Ces types déclaraient `?: string`, donc
 * `avatar !== undefined` était VRAI pour un `null` et `avatar.trim()` levait
 * `TypeError: Cannot read properties of null` — l'écran restait figé sur son
 * squelette, sans état d'erreur, dès le premier auteur sans photo (mesuré :
 * le compte `demo-test-stagin` du fil de recette). Les fixtures ne portaient
 * aucun `null` : aucun témoin ne pouvait rougir.
 *
 * La règle, ici et pour tout port qui suivra : **un champ OPTIONNEL de la
 * passerelle se déclare `?: T | null`**, et le site qui le consomme teste le
 * TYPE (`typeof x === 'string'`), jamais l'absence.
 */
export type FeedAuthor = {
  readonly id: string;
  readonly username?: string | null;
  readonly displayName?: string | null;
  readonly avatar?: string | null;
};

export type FeedMedia = {
  readonly id: string;
  readonly mimeType?: string | null;
  readonly fileUrl: string;
  readonly thumbnailUrl?: string | null;
  readonly thumbHash?: string | null;
  readonly width?: number | null;
  readonly height?: number | null;
  /** MILLISECONDES — `PostMedia.duration Int? // ms` (`schema.prisma:3610`),
   * que iOS formate en `formatDuration(milliseconds:)`
   * (`MeeshyVideoThumbnail.swift:50`). Le nom porte l'unité jusqu'au modèle
   * de carte (`FeedCardMedia.durationMs`) : une seconde lue pour une
   * milliseconde donne une pastille « 0:28 » sur un clip de 28 ms. */
  readonly duration?: number | null;
  readonly caption?: string | null;
  /**
   * LA LANGUE SOURCE DE LA LÉGENDE (#6280, `PostMedia.captionLanguage`,
   * `schema.prisma:3638`) — DISTINCTE de `Post.originalLanguage` : une
   * légende de média n'est pas le corps du post (CLAUDE.md § Prisme, trois
   * contenus jamais confondus même à chaînes égales, directive porteur
   * #6280). `null`/absente ⇒ la langue de la légende n'a pas encore été
   * détectée par le pipeline.
   */
  readonly captionLanguage?: string | null;
  /**
   * `{ [langue]: { text, translationModel, confidenceScore?, createdAt,
   * updatedAt? } }` (#6280, `PostMedia.captionTranslations`,
   * `schema.prisma:3645`) — MÊME forme que `Post.translations`, dépouillée
   * par `buildPostTranslationRecord` (`@meeshy/shared`), jamais par
   * `buildTranslationRecord` (dialecte TABLEAU de `Message.translations`).
   * DISTINCTE de `PostMedia.translations` (déjà prise par les pistes
   * audio/transcriptions traduites — jamais une légende dedans).
   */
  readonly captionTranslations?: unknown;
  readonly alt?: string | null;
  /**
   * LA LANGUE SOURCE DU TEXTE ALTERNATIF (#7392, `PostMedia.altLanguage`,
   * servie par `postIncludes.ts`) — le TROISIÈME couple de ce média, distinct
   * de celui de la légende comme de celui du corps du post (directive porteur
   * #6280 : trois contenus jamais confondus même à chaînes égales).
   *
   * Ces deux clés n'étaient PAS déclarées jusqu'au 2026-11-07 : la passerelle
   * les servait, le décodage les jetait, et `altText` sortait donc brut — dans
   * la langue de l'auteur, pour la seule chaîne qu'un lecteur d'écran
   * PRONONCE. Ce n'était pas un résolveur à corriger en aval, c'était une
   * donnée absente de la forme lue.
   */
  readonly altLanguage?: string | null;
  /**
   * `{ [langue]: { text, translationModel, confidenceScore?, createdAt,
   * updatedAt? } }` (#6737, `PostMedia.altTranslations`) — MÊME forme que
   * `captionTranslations` et `Post.translations`, donc même dépouillement par
   * `buildPostTranslationRecord` (@meeshy/shared), jamais celui du dialecte
   * TABLEAU de `Message.translations`. DISTINCTE de `PostMedia.translations`
   * (déjà prise par les pistes audio traduites).
   */
  readonly altTranslations?: unknown;
  readonly order?: number | null;
  /** La transcription d'un vocal (`PostMedia.transcription`, forme de `Attachment.transcription`). */
  readonly transcription?: Attachment['transcription'] | null;
  /** Les pistes audio traduites et leurs transcriptions (`PostMedia.translations`) — dépouillées par `transcriptTranslationTracks`. */
  readonly translations?: Attachment['translations'] | null;
  /** Octets de l'original (`PostMedia.fileSize`) : le tier moyen élit le plus léger des deux rendus vidéo. */
  readonly fileSize?: number | null;
  /** Variantes WebP responsive (`PostMedia.imageVariants`, #11260). */
  readonly imageVariants?: readonly ImageVariant[] | null;
  /** Les mêmes largeurs en AVIF (`PostMedia.avifVariants`, #11262). */
  readonly avifVariants?: readonly ImageVariant[] | null;
  /** Rendus additionnels (`PostMedia.renditions`, #11261) : le H.264 de compatibilité d'une vidéo HEVC. */
  readonly renditions?: readonly MediaRendition[] | null;
};

/**
 * L'ORIGINAL D'UNE REPUBLICATION (#6278 c) — la forme que `repostOfInclude`
 * sert (`services/gateway/src/services/posts/postIncludes.ts:236-270`),
 * réduite à ce que la CARTE CITÉE peint : auteur, corps (Prisme), médium
 * (POST/REEL/STORY/STATUS — la puce et le clic distinguent le repost d'un
 * réel de celui d'une story, § `FeedPostCard.swift:822-910`), une vignette et
 * le compte de « j'aime » de l'ORIGINAL (iOS n'affiche que celui-ci sur la
 * carte imbriquée, jamais les quatre autres compteurs).
 */
export type FeedRepostOf = {
  readonly id?: string;
  readonly type?: string;
  readonly content?: string | null;
  readonly originalLanguage?: string | null;
  readonly translations?: unknown;
  readonly moodEmoji?: string | null;
  readonly createdAt?: string | Date;
  readonly likeCount?: number | null;
  /** LES COMMENTAIRES DE L'ORIGINAL SONT FERMÉS (#16541) — ils le sont alors aussi sur ses republications. */
  readonly commentsDisabled?: boolean | null;
  /** `id` OPTIONNEL, à la différence de `FeedPost.author` — le seul champ que
   * l'ANCIENNE forme de `FeedRepostOf` exposait (`repostOfHandle`, avant
   * #6278 c) ne le portait pas, et les fixtures qui la peuplaient n'en
   * fournissent toujours aucun. */
  readonly author?: (Omit<FeedAuthor, 'id'> & { readonly id?: string }) | null;
  readonly media?: readonly FeedMedia[] | null;
  /** Le document canvas de l'ORIGINAL (`repostOfInclude.storyEffects`) — la carte d'un contenu dessine sa scène (#20234). */
  readonly storyEffects?: unknown;
  /** Le son de fond de l'ORIGINAL (`repostOfInclude.audioUrl`). */
  readonly audioUrl?: string | null;
};

/**
 * `X-Canvas-Caps: 3` (#6514) — sans cet en-tête, la passerelle traite le
 * lecteur en client ancien (table O17, `negotiateWireStoryEffects`,
 * `services/gateway/src/services/posts/storyEffectsV3.ts`) : elle OMET
 * `storyEffects` d'un post à média et remplace celui d'un post sans média par
 * une sentinelle v1. L'agencement choisi par l'auteur, qui vit dans ce
 * document, n'arriverait jamais. Le niveau est celui qu'annoncent iOS
 * (`ClientInfoProvider.swift`) et Android (`ClientCapabilitiesInterceptor.kt`).
 *
 * Posé sur le fil, le détail d'une publication (l'agencement) ET, depuis
 * #6899 (T3), les TROIS ports du lecteur de stories (`lib/api/stories.ts`) —
 * ce dernier sait désormais rendre un document canvas v3 par le MÊME moteur
 * de scène (`ScenePlayer`, D-79), plus seulement le fond v1
 * (`storyEffects.background`). L'en-tête et le rendu v3 du lecteur partent
 * dans le MÊME commit (§ 3 de la spécification `stories-lecteur`) : l'en-tête
 * seul ferait tomber le fond v1 SENTINELLE d'une story v3 sans média (elle
 * arriverait v3 et personne ne la peindrait).
 */
export const CANVAS_CAPS_HEADERS: Readonly<Record<string, string>> = { 'X-Canvas-Caps': '3' };

export type IdentityRefDeps = { readonly transport: HttpTransport; readonly identityRefs?: IdentityRefPort };

/**
 * **UNE PAGE DE PUBLICATIONS OU DE COMMENTAIRES SANS LES IDENTITÉS DÉJÀ
 * CONNUES** (#26651) — `requestPublications` pour chaque `GET social.posts`
 * (fil, réels, communauté, enregistrées, hashtag, profil, proximité, stories et
 * leur delta, humeurs) sous `identity-ref-feed` ; `requestComments` pour les
 * commentaires et les réponses sous `identity-ref-comments`. L'appelant garde
 * son adresse et ses en-têtes ; la requête peut repartir une fois sans la
 * capacité, la page arrive alors entière.
 *
 * Passent ailleurs, parce que la passerelle ne les réduit pas : une publication
 * seule, la recherche, une création.
 *
 * Même port et même règle que la liste et les messages : celui que l'appelant
 * pose, sinon celui de l'application pour le transport de la session. Un autre
 * transport lit comme avant. La mécanique se charge à la demande, dans le
 * morceau que la liste a déjà demandé au démarrage.
 */
function requestAuthored<Row>(surface: AuthoredSurface, { transport, identityRefs }: IdentityRefDeps, request: HttpRequest): Promise<ApiResult<readonly Row[]>> {
  if (identityRefs === undefined && transport !== httpTransport) return transport.request<readonly Row[]>(request);
  /* Le morceau introuvable (hors ligne après une mise à jour) laisse la lecture partir entière, comme avant. */
  return import('@/lib/people/web-identity-ref-port').then(
    ({ readAuthoredWithIdentityRefs, webIdentityRefPort }) =>
      readAuthoredWithIdentityRefs(identityRefs ?? webIdentityRefPort, surface, (capability) =>
        transport.request<readonly Row[]>({ ...request, headers: { ...request.headers, ...capability } }),
      ),
    () => transport.request<readonly Row[]>(request),
  );
}

export const requestPublications = <Row>(deps: IdentityRefDeps, request: HttpRequest): Promise<ApiResult<readonly Row[]>> => requestAuthored<Row>('feed', deps, request);

export const requestComments = <Row>(deps: IdentityRefDeps, request: HttpRequest): Promise<ApiResult<readonly Row[]>> => requestAuthored<Row>('comments', deps, request);

export type FeedPost = {
  readonly id: string;
  /** `'POST' | 'REEL' | …` — l'union complète vit côté serveur
   * (`PostType`, `schema.prisma`) ; ce client ne distingue que REEL du reste. */
  readonly type: string;
  readonly createdAt: string | Date;
  readonly content?: string | null;
  readonly originalLanguage?: string | null;
  /** La carte `langue → { text, … }` d'UN POST (`schema.prisma:911`) —
   * dépouillée par `lib/feed/text.ts#resolveFeedText`, jamais relue ici
   * telle quelle (D-14). */
  readonly translations?: unknown;
  readonly author?: FeedAuthor | null;
  /** L'EMOJI D'UNE HUMEUR (`Post.moodEmoji`, type STATUS) — servi par le
   * détail (`postScalarSelect`) ; lu par la page de l'humeur (#10813). */
  readonly moodEmoji?: string | null;
  readonly media?: readonly FeedMedia[] | null;
  /**
   * LE DOCUMENT CANVAS de la publication (#6514) — laissé `unknown` : ce
   * client n'en lit QU'UN champ, l'agencement choisi par l'auteur, par
   * `resolveMosaicLayout` (`lib/feed/mosaic-layout.ts`), jamais ailleurs. Il
   * n'est servi que si la requête annonce `CANVAS_CAPS_HEADERS` (ci-dessous).
   */
  readonly storyEffects?: unknown;
  /** LE SON DE FOND d'une humeur ou d'une story (`Post.audioUrl`), sans visuel : la carte d'un contenu le joue (#20234). */
  readonly audioUrl?: string | null;
  /** Sa durée, en MILLISECONDES (`Post.audioDuration`). */
  readonly audioDuration?: number | null;
  /** L'ÉCHÉANCE d'une story ou d'un statut (`Post.expiresAt`, servie par `postScalarSelect`) — absente : le post ne s'éteint pas. */
  readonly expiresAt?: string | Date | null;
  readonly repostOf?: FeedRepostOf | null;
  /**
   * LES COMMENTAIRES FERMÉS (#16541) — `Post.commentsDisabled`, servi sur
   * toute publication ; absent ⇒ ouverts. Lu par `commentsClosed`
   * (`lib/feed/comments-closed.ts`), jamais ailleurs.
   */
  readonly commentsDisabled?: boolean | null;
  /**
   * LES PERSONNES QUE LE SERVEUR A RÉSOLUES (#7032) — `PostReference[]` aplati
   * par `withMentions` (`services/gateway/src/services/posts/postReferences.ts`),
   * servi sous `mentions` par TOUS les chemins de liste (feed, hashtag, réels,
   * statuts, profil). Seul `username` est déclaré ici : c'est le seul champ que
   * le texte enrichi consomme, et un type plus large ferait entrer dans le cache
   * persisté des profils qu'aucune surface ne peint.
   *
   * **ABSENT ≠ VIDE.** `undefined` (une relation que le `select` n'a pas
   * chargée — c'est le cas du post ORIGINAL d'une republication) veut dire « le
   * serveur ne s'est pas prononcé » et laisse tout handle cliquable ; `[]` est
   * un VERDICT et n'en laisse aucun. Le doc-comment de `withNestedRepostMentions`
   * insiste sur cette distinction côté serveur ; la perdre ici la rendrait
   * inutile.
   */
  readonly mentions?: readonly { readonly username: string }[] | null;
  /**
   * LES LIENS SUIVIS (#7827) — `metadata.trackingLinks` en REST, hissé en
   * `trackingLinks` sur le socket (`routes/posts/publication.ts`). `unknown` :
   * seul `trackingLinksOf` (`@meeshy/shared/utils/text-segments`) les lit, et
   * il écarte ce qui n'a pas la forme d'un `{ url, token }`.
   */
  readonly metadata?: unknown;
  /** La source de classement servie par item (#10501), lue par `servedListingOf`. */
  readonly rankingSource?: unknown;
  /** Le listing servi, posé au chargement de la page (`withServedListing`) — absent si le serveur ne dit rien. */
  readonly servedListing?: ServedListing;
  readonly trackingLinks?: unknown;
  /** LES VUES (`Post.viewCount`, servies par toute lecture) — lues par la carte d'un lien de contenu (#19334). */
  readonly viewCount?: number | null;
  /** L'APERÇU DES COMMENTAIRES (`commentsPreviewInclude`, trois racines au plus) — la carte en montre les premiers sous ses actions. */
  readonly comments?: readonly PostComment[] | null;
  /** LES IMPRESSIONS (`Post.impressionCount`, `postScalarSelect`) — montrées à l'auteur seul, avec les vues. */
  readonly impressionCount?: number | null;
  readonly likeCount?: number | null;
  readonly commentCount?: number | null;
  readonly repostCount?: number | null;
  readonly bookmarkCount?: number | null;
  readonly shareCount?: number | null;
  readonly isLikedByMe?: boolean | null;
  readonly isBookmarkedByMe?: boolean | null;
  /** LA VUE DU LECTEUR (#21166) — absente quand la passerelle n'a pas pu la lire : « inconnue », jamais « pas vue ». */
  readonly isViewedByMe?: boolean | null;
  readonly isRepostedByMe?: boolean | null;
  /**
   * CE QUE CE POST A RAPPORTÉ AU LECTEUR (#9570, contrat #9569) — entier ≥ 0,
   * servi sur les LECTURES à un lecteur connecté, jamais sur `repostOf` ni sur
   * une réponse d'écriture. Absent ⇒ « garde ce que tu sais », jamais zéro.
   * Il peut BAISSER (une reprise, #9584) : la loi est `lib/feed/viewer-points.ts`.
   */
  readonly viewerPoints?: number | null;
  /**
   * L'INSTANT SERVEUR DE LA DERNIÈRE ANNONCE appliquée à `viewerPoints`
   * (`engagement:post-updated`, ms) — JAMAIS servi : le client le pose dans
   * son cache pour qu'une annonce plus ancienne arrivée en retard ne défasse
   * pas une plus récente. `null`/absent ⇒ aucune annonce appliquée.
   */
  readonly viewerPointsAt?: number | null;
  /**
   * L'AUDIENCE DE LA CARTE (#6484) — `postScalarSelect` la sert TOUJOURS
   * (`postIncludes.ts:341`) ; absente seulement quand un `select` plus
   * étroit ne la demande pas (une fixture, un port qui ne l'a jamais lue).
   * `performRepost` la lit pour appliquer la loi d'audience PARTAGÉE
   * (`@meeshy/shared/utils/repost-audience`, D-100) : jamais élargir la
   * diffusion d'un original restreint.
   */
  readonly visibility?: PostVisibility | null;
  /** LE MAILLON — le repost VISÉ, pas la racine (`repost-target.ts` §
   * FORMAT). `originalRepostOfId` ci-dessous grimpe déjà à la racine côté
   * serveur ; les deux voyagent ensemble parce que `repostTargetId()` a
   * besoin des deux pour décider laquelle sert de cible. */
  readonly repostOfId?: string | null;
  /** LA RACINE de la chaîne de republications (#6484,
   * `@meeshy/shared/utils/repost-target`) — `repostTargetId()` grimpe
   * jusqu'ici pour que republier un repost republie l'ORIGINAL, jamais une
   * coquille encastrée. */
  readonly originalRepostOfId?: string | null;
};

/**
 * `FeedPagination` — la forme RÉELLE que `envoyerFeedUnifie` sert sous
 * `pagination` (`services/gateway/src/routes/posts/feed.ts:299-305` :
 * `{ limit, hasMore, nextCursor, form: 'keyset' }`), PAS `PaginationMeta`
 * (`total`/`offset`) malgré le typage large de `ApiSuccess.pagination` —
 * cette route-là ne sert jamais de compte total, son curseur est OPAQUE.
 */
export type FeedPagination = { readonly limit: number; readonly hasMore: boolean; readonly nextCursor: string | null };
export type FeedPage = { readonly posts: readonly FeedPost[]; readonly pagination: FeedPagination };
export type FeedPageParam = string | undefined;
export type FeedInfiniteData = InfiniteData<FeedPage, FeedPageParam>;

/**
 * `flattenFeedPages` — même loi que `flattenConversationPages`
 * (`conversations-pages.ts`) : DÉDOUBLONNE par id, la PREMIÈRE occurrence
 * gagne. FONCTION DE MODULE — `select` doit rester la MÊME référence entre
 * deux fabriques pour que `QueryObserver` la mémorise.
 */
/* Le paramètre ne demande que les PAGES (#7083) : le type du CURSEUR ne
   participe pas à l'aplatissement, et l'exiger obligeait tout appelant dont
   l'observateur rend `pageParam: unknown` à poser une assertion pour rien. */
export function flattenFeedPages(data: { readonly pages: readonly FeedPage[] }): readonly FeedPost[] {
  const seen = new Set<string>();
  const result: FeedPost[] = [];
  for (const page of data.pages) {
    for (const post of page.posts) {
      if (seen.has(post.id)) continue;
      seen.add(post.id);
      result.push(post);
    }
  }
  return result;
}

/**
 * `nextFeedCursor` — `getNextPageParam` de `useInfiniteQuery`, MÊME garde
 * « zéro progrès » que `nextConversationsCursor` (`conversations-pages.ts`) :
 * `hasMore` faux, `nextCursor` absent, curseur STAGNANT, page VIDE, et AUCUN
 * id neuf dans la page qui vient d'arriver ⇒ pas de curseur suivant, jamais
 * une boucle sans fin.
 */
export function nextFeedCursor(
  lastPage: FeedPage,
  allPages: readonly FeedPage[],
  lastPageParam: FeedPageParam,
): FeedPageParam {
  if (lastPage.pagination.hasMore !== true) return undefined;
  const { nextCursor } = lastPage.pagination;
  if (nextCursor === null) return undefined;
  if (nextCursor === lastPageParam) return undefined;
  if (lastPage.posts.length === 0) return undefined;

  const priorIds = new Set<string>();
  for (const page of allPages) {
    if (page === lastPage) continue;
    for (const post of page.posts) priorIds.add(post.id);
  }
  const hasNewRow = lastPage.posts.some((p) => !priorIds.has(p.id));
  return hasNewRow ? nextCursor : undefined;
}
