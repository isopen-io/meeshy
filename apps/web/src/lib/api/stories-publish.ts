import type { CanvasV3 } from '@meeshy/shared/types/canvas-v3';
import type { PostVisibility } from '@meeshy/shared/types/post';
import type { PostReferenceInput } from '@meeshy/shared/types/post-reference';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';

import { publicationOrigin, type OriginResolver } from '@/lib/location/publication-origin';
import type { PublicationKind } from '@/lib/stories/publication-kind';
import { unclaimedStoryMediaIds } from '@/lib/stories/story-document';

import type { ConversationsDeps } from './conversations';
import { CANVAS_CAPS_HEADERS } from './feed-pages';
import { VIEWER_ID as FIXTURE_VIEWER_ID } from './fixtures-base';
import type { ApiResult } from './http';

/**
 * LE PORT DE PUBLICATION D'UNE STORY (#6900, § 3.3 de la spécification) —
 * `POST posts.root` (`services/gateway/src/routes/posts/core.ts:370-462`),
 * `type: 'STORY'`. `CANVAS_CAPS_HEADERS` part comme sur les trois autres ports
 * de `lib/api/stories.ts`.
 *
 * **`visibility` PART UNIQUEMENT quand l'auteur l'a CHOISIE** (#7683, D-115) :
 * absente, la passerelle pose son propre défaut (`FRIENDS` pour une story,
 * `PUBLIC` sinon, `core.ts:421`) — un défaut recopié ici en littéral serait
 * exactement la faute qui avait laissé les stories web à `FRIENDS` pendant que
 * les posts naissaient publics. Le studio (`story-compose.tsx`) ne pose ce
 * champ que depuis `draft.visibility`, jamais un repli inventé.
 *
 * **La garde `MEDIA_NOT_CLAIMED` est rejouée AVANT tout envoi** (`core.ts:146-158`) :
 * un objet qui adresse un `postMediaId` absent de `mediaIds` pointerait dans
 * le vide, drapeau serveur armé ou non — le port refuse, aucun octet ne part.
 *
 * **`CanvasV3Schema` n'est PAS rejoué à l'exécution (revue-correction)** :
 * il est déclaré avec le `zod` COMPLET, et Rollup range tout `zod` sous UN
 * chunk — celui que la vingtaine d'écrans validant en `zod/mini` (profil,
 * communautés, liens, appels…) téléchargent. Mesuré : ce chunk passait de
 * 5,53 à 18,75 Ko gzip pour tous ces écrans ; séparer `zod/v4/classic` n'en
 * sortait que 4,49 (le noyau partagé grossit avec ce que le complet utilise).
 * Le document ne vient d'aucune saisie structurelle : il sort d'UN composeur
 * TYPÉ (`composeStoryCanvas`, `CanvasV3`) dont CHAQUE forme possible est
 * prouvée contre `CanvasV3Schema` par `story-document.test.ts`. La passerelle
 * reste juge (`CANVAS_INVALID`, `core.ts:118-129`), et son refus se dit.
 */
export type PublishStoryParams = ConversationsDeps & {
  /**
   * **LE FORMAT PUBLIÉ** (#7497) — le studio est le composer UNIQUE de la
   * story, du post et du réel : le même canevas part sous le `type` que
   * l'auteur publie. Absent ⇒ `STORY`. La passerelle pose la visibilité par
   * défaut du format (`FRIENDS` pour une story, `PUBLIC` sinon, `core.ts`).
   */
  readonly type?: PublicationKind;
  /**
   * **L'AUDIENCE CHOISIE PAR L'AUTEUR** (#7683) — absente tant que rien n'est
   * choisi (D-111, § « `visibility` n'est PAS envoyée » sans choix). Jamais
   * `visibilityUserIds` : le studio n'offre aucun mode nominatif choisissable
   * (`ONLY`/`EXCEPT` restent grisés, `publication-audience.ts`).
   */
  readonly visibility?: PostVisibility;
  /**
   * **LE CONTENU DE LA PUBLICATION** — `Post.content`, jamais « la légende »
   * (commentaire corrigé, #6944 : il DISAIT « LA LÉGENDE », et c'est
   * exactement la confusion que la directive porteur du 2026-09-17 a levée).
   * Le dépôt tient TROIS contenus distincts, même à chaînes égales :
   * `Post.content` (ci-dessous), `PostMedia.caption` ({@link mediaCaption}) et
   * `PostMedia.alt`.
   *
   * Une story n'en a pas : son texte vit dans `storyEffects`, et l'envoyer
   * ici le ferait rendre DEUX FOIS chez le lecteur (l'objet du canevas, puis
   * sa copie sous la carte) — miroir du `content: nil` iOS
   * (`StoryViewModel+PublicationUpload.swift:378-391`). Le champ reste absent
   * du corps, jamais une chaîne vide POSÉE quand même.
   */
  readonly content?: string;
  /**
   * **LA LÉGENDE DE CHAQUE MÉDIA** — `PostMedia.caption`, la carte
   * `{ postMediaId → texte }` que `POST /posts` attend
   * (`CreatePostSchema.mediaCaption`, `routes/posts/types.ts:282`, bornée à
   * 1000 caractères et IGNORÉE pour tout id absent de `mediaIds`).
   * `PostService.applyMediaCaption` l'écrit et déclenche sa traduction
   * (#6280) — c'est donc ELLE, et jamais `content`, qui porte « la légende de
   * l'image ou de la vidéo de fond ». Composée par
   * `storyMediaTextPayload` (`lib/stories/media-caption.ts`), jamais à la
   * main : la borne et le rejet des entrées vides y vivent une fois.
   */
  readonly mediaCaption?: Record<string, string>;
  /**
   * **LE TEXTE ALTERNATIF DE CHAQUE MÉDIA** (#8518) — `PostMedia.alt`, la
   * carte `{ postMediaId → texte }` de `CreatePostSchema.mediaAlt`
   * (`routes/posts/types.ts:273`), même contrat que {@link mediaCaption} ;
   * composée par `storyMediaTextPayload`.
   */
  readonly mediaAlt?: Record<string, string>;
  readonly originalLanguage?: string;
  /**
   * **LA STORY PART AUSSI EN RÉEL** (#9476, `CreatePostSchema.alsoAsReel`) —
   * la passerelle publie la story ET un réel aux médias COPIÉS, ou rien
   * (`REEL_NOT_QUALIFIED`, 422). Absent ⇒ la clé ne part pas : le corps d'un
   * client antérieur, que la passerelle lit « story seule ».
   */
  readonly alsoAsReel?: boolean;
  /** **LES COMMENTAIRES FERMÉS DÈS LA PUBLICATION** (#16541, `CreatePostSchema.commentsDisabled`) — absent ⇒ la clé ne part pas. */
  readonly commentsDisabled?: boolean;
  /** **LA COMMUNAUTÉ OÙ LA PUBLICATION PART** (#21454, `CreatePostSchema.communityId`) — absente ⇒ la clé ne part pas. */
  readonly communityId?: string;
  /** **LES PERSONNES POSÉES SUR LA SCÈNE** (#26805, `CreatePostSchema.mentions`) — absentes ⇒ la clé ne part pas. */
  readonly mentions?: readonly PostReferenceInput[];
  readonly storyEffects: CanvasV3;
  readonly mediaIds: readonly string[];
  /**
   * **LA CLÉ D'IDEMPOTENCE** (#10316, `X-Client-Mutation-Id`) — un rejeu du
   * même contenu sous la même clé rend la publication déjà écrite, jamais une
   * seconde. Absente ⇒ l'en-tête ne part pas (le corps d'un client antérieur).
   */
  readonly clientMutationId?: string;
  readonly signal?: AbortSignal;
  /** **LA VILLE D'ORIGINE** (spec 2026-12-06 § 1) — `originPosition` arrondie à la ville, ou rien. */
  readonly origin?: OriginResolver;
};

export type PublishStoryResult = { readonly id: string };

let fixturePublications = 0;

/**
 * **LES STORIES PUBLIÉES EN FIXTURES** (#7707) — le pendant de
 * `recordFixtureMood`/`fixtureMoods` (`api/status.ts`) : sans lui, publier
 * une story de plusieurs pages hors réseau n'a AUCUN effet observable, le
 * plateau (`loadStoryTray`) resservant le corpus littéral d'origine à la
 * première invalidation. Ne vit que le temps de l'onglet (jamais
 * `localStorage`) : les fixtures sont un corpus de démonstration.
 */
export type FixtureStory = { readonly id: string; readonly authorId: string; readonly createdAt: string };

const fixturePosts: FixtureStory[] = [];

export function recordFixtureStory(entry: FixtureStory): void {
  fixturePosts.unshift(entry);
}

/** Les stories publiées dans cet onglet, la plus récente d'abord — même
 * ordre que le corpus servi (`createdAt desc`), et `createdAt` est l'instant de
 * la PUBLICATION, comme le pose la passerelle — jamais celui de la lecture du
 * plateau, qui rajeunirait la story à chaque invalidation. */
export function fixtureStories(): readonly FixtureStory[] {
  return fixturePosts;
}

/** Rend le registre vide : un témoin qui publie en fixtures ne laisse rien au fichier suivant. */
export function resetFixtureStories(): void {
  fixturePosts.length = 0;
}

export async function publishStory(params: PublishStoryParams): Promise<ApiResult<PublishStoryResult>> {
  const unclaimed = unclaimedStoryMediaIds(params.storyEffects, params.mediaIds);
  if (unclaimed.length > 0) {
    return { ok: false, status: 0, error: 'Un média de la story n’a pas été référencé', code: 'MEDIA_NOT_CLAIMED' };
  }

  if (__FIXTURES__ && params.source === 'fixtures') {
    fixturePublications += 1;
    const id = `fx-story-${fixturePublications}`;
    (await import('./fixture-story-removals')).forgetFixtureRemoval(id);
    if ((params.type ?? 'STORY') === 'STORY') recordFixtureStory({ id, authorId: FIXTURE_VIEWER_ID, createdAt: new Date().toISOString() });
    return { ok: true, data: { id } };
  }

  const origin = await (params.origin ?? publicationOrigin)();
  return params.transport.request<PublishStoryResult>({
    method: 'POST',
    path: postsEndpoints.root,
    headers: params.clientMutationId !== undefined ? { ...CANVAS_CAPS_HEADERS, 'X-Client-Mutation-Id': params.clientMutationId } : CANVAS_CAPS_HEADERS,
    body: {
      type: params.type ?? 'STORY',
      ...(params.visibility !== undefined ? { visibility: params.visibility } : {}),
      ...(params.content !== undefined && params.content !== '' ? { content: params.content } : {}),
      ...(params.originalLanguage !== undefined ? { originalLanguage: params.originalLanguage } : {}),
      ...(params.mediaCaption !== undefined ? { mediaCaption: params.mediaCaption } : {}),
      ...(params.mediaAlt !== undefined ? { mediaAlt: params.mediaAlt } : {}),
      ...(params.alsoAsReel === true ? { alsoAsReel: true } : {}),
      ...(params.commentsDisabled === true ? { commentsDisabled: true } : {}),
      ...(params.communityId !== undefined ? { communityId: params.communityId } : {}),
      ...(params.mentions !== undefined ? { mentions: params.mentions } : {}),
      storyEffects: params.storyEffects,
      mediaIds: params.mediaIds,
      ...origin,
    },
    ...(params.signal !== undefined ? { signal: params.signal } : {}),
  });
}
