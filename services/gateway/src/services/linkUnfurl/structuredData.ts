/**
 * LES DONNÉES STRUCTURÉES D'UN CONTENU PUBLIC (#22422) — ce qu'un moteur lit en
 * `application/ld+json` sur la page d'un post, d'un réel, d'une story ou d'une humeur.
 *
 * Décision : `services/gateway/decisions/2026-12-06-un-contenu-public-s-indexe-a-son-adresse-et-la-seulement-22422.md`.
 *
 * Ce module ne lit rien et ne décide pas qui a droit à quoi : il reçoit ce que la CARTE
 * sert déjà (titre, texte, auteur, images, vidéo jouable) et le redit dans le vocabulaire
 * de schema.org. Il n'a aucun champ pour un compteur, une audience ou un commentaire.
 */

import type { UnfurlVideo } from './page';

/** Le logo de la marque, servi par l'image web (`apps/web/public/brand/logo.png`, `BRAND_LOGO_PATH`). */
export const BRAND_LOGO_PATH = '/brand/logo.png';

export type ContentStructuredDataInput = {
  readonly origin: string;
  /** L'adresse canonique du contenu. */
  readonly url: string;
  readonly title: string;
  /** Le texte de l'auteur que la carte sert, s'il y en a un. */
  readonly text: string | null;
  /** La description de la carte (le texte, sinon la nature du média). */
  readonly description: string;
  readonly language: string | null;
  readonly authorName: string;
  readonly authorUrl: string;
  readonly publishedTime: string | null;
  /** Les images que la page annonce, la large d'abord. */
  readonly images: readonly string[];
  /** Le contenu se montre par une vidéo. */
  readonly isVideo: boolean;
  /** Le fichier que `og:video` annonce déjà, sinon rien. */
  readonly video: UnfurlVideo | null;
  readonly durationMs: number | null;
};

const withoutAbsent = (entries: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null && value !== undefined));

/** Une durée en millisecondes, en ISO 8601 (`PT42S`). */
export function isoDuration(durationMs: number | null): string | null {
  return durationMs !== null && Number.isFinite(durationMs) && durationMs >= 1000 ? `PT${Math.round(durationMs / 1000)}S` : null;
}

/** Une date de publication lisible, en ISO 8601 ; `null` pour toute autre valeur. */
export function isoDate(value: unknown): string | null {
  return value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

export function contentStructuredData(input: ContentStructuredDataInput): Readonly<Record<string, unknown>> {
  const shared = {
    author: { '@type': 'Person', name: input.authorName, url: input.authorUrl },
    url: input.url,
    mainEntityOfPage: { '@type': 'WebPage', '@id': input.url },
    inLanguage: input.language,
    publisher: {
      '@type': 'Organization',
      name: 'Meeshy',
      url: `${input.origin}/`,
      logo: { '@type': 'ImageObject', url: `${input.origin}${BRAND_LOGO_PATH}` }
    }
  };
  if (input.isVideo) {
    return withoutAbsent({
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: input.title,
      description: input.description,
      thumbnailUrl: input.images,
      uploadDate: input.publishedTime,
      duration: isoDuration(input.durationMs),
      contentUrl: input.video?.url ?? null,
      ...shared
    });
  }
  return withoutAbsent({
    '@context': 'https://schema.org',
    '@type': 'SocialMediaPosting',
    headline: input.title,
    articleBody: input.text,
    description: input.text === null ? input.description : null,
    datePublished: input.publishedTime,
    image: input.images,
    ...shared
  });
}
