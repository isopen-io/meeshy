/**
 * L'APERÇU D'UNE FICHE POUR LES ROBOTS (#18865, chantier #18857).
 *
 * PAR DÉFAUT, AUCUNE CARTE NOMMÉE : un profil ne se montre qu'à un membre connecté (directive
 * du porteur, #10205), et le robot d'aperçu n'en est pas un. La route rend l'aperçu GÉNÉRIQUE
 * de Meeshy sans lire `User` tant que le drapeau serveur `PERSON_UNFURL_NAMED_CARD` n'est pas
 * `true` — la question est posée au porteur par une issue `décision-produit` sous #18857.
 * Dans une conversation Meeshy, le lecteur CONNECTÉ reçoit la carte par la porte de la fiche
 * (`GET /directory/people/:handle?via=link`), jamais par cette page.
 *
 * Drapeau allumé : `/u/<pseudo>` et `/@<pseudo>` se déplient en carte de profil : « Amani Diallo (@amani) sur Meeshy »,
 * son IMAGE COMPOSÉE pour image (`GET /people/:username/og.png`, #19396 : avatar ou initiales, nom, pseudo,
 * bio, adresse courte, QR du profil, à la couleur d'accent — niveau PUBLIC seulement), sa bio pour texte.
 *
 * Le robot est un lecteur ANONYME, lisible par n'importe qui : la carte ne porte JAMAIS plus
 * que le niveau PUBLIC. Ce que la fiche réserve à un cercle (présence, pays, fuseau, adresses
 * d'un cercle, ville d'un cercle) ne part pas : le `select` ne le charge même pas, hormis la
 * ville, dont `servedCity` — la loi du dépôt, au niveau PUBLIC — décide.
 *
 * Même page et mêmes lois que l'aperçu d'un lien de conversation (`page.ts`) : ce module ne
 * compose que ce qui change. Un pseudo inconnu, un compte désactivé, supprimé ou inactif, une
 * personne qui se cache de la recherche (ou dont la préférence est illisible : fail-closed) rendent
 * l'aperçu générique, le MÊME pour tous : il ne dit pas si la fiche existe.
 *
 * Langue : celle du lecteur (`Accept-Language`), puis le français. La bio, elle, est servie dans
 * sa langue d'origine : aucune traduction de bio n'est stockée (Prisme, règle 1 — l'absence de
 * traduction sert l'original), et ce module n'en fabrique pas.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { usernamePatternSource } from '@meeshy/shared/types';
import { servedCity } from '@meeshy/shared/utils/profile-city';
import { resolveUserLanguagesOrdered } from '@meeshy/shared/utils/conversation-helpers';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';
import { servedProfileAccentColor } from '@meeshy/shared/utils/profile-accent';
import { createHash } from 'node:crypto';
import { loadPrivacyPreferencesCached } from '../preferences/privacy-cache';
import { publicMediaUrlFromEnv } from '../attachments/publicMediaUrl';
import { UNFURL_COPY } from './catalog';
import { OG_FRAMES, type OgImageRef } from './ogImage/faces';
import { storageKeyOfMediaUrl } from './ogImage/storedImage';
import { cleanUserText, composeLinkUnfurl, LINK_UNFURL_OPEN_QUERY, unfurlLanguage, type LinkUnfurl } from './page';

const USERNAME = new RegExp(usernamePatternSource);
const USERNAME_MAX = 64;
const NAME_MAX = 40;
const BIO_MAX = 160;
const CITY_MAX = 40;
const SEPARATOR = ' · ';

/** La carte nommée ne s'allume que sur `PERSON_UNFURL_NAMED_CARD=true` explicite. */
export function personUnfurlNamedCardEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.PERSON_UNFURL_NAMED_CARD === 'true';
}

/** Un pseudo plausible. Tout le reste est inconnu, sans lecture. */
export function isPersonHandle(handle: string): boolean {
  return handle.length > 0 && handle.length <= USERNAME_MAX && USERNAME.test(handle);
}

export type PersonUnfurlSource = {
  readonly id: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar: string | null;
  readonly banner: string | null;
  readonly bio: string | null;
  readonly city: string | null;
  readonly cityCircle: string | null;
  readonly profileAccentColor: string | null;
  /** Les trois rangs DÉCLARÉS du Prisme (#19373) : matière de `languages`, jamais servis bruts. */
  readonly systemLanguage: string | null;
  readonly regionalLanguage: string | null;
  readonly customDestinationLanguage: string | null;
  readonly isActive: boolean;
  readonly deletedAt: Date | null;
  readonly deactivatedAt: Date | null;
  readonly hidesFromSearch: boolean;
};

/** Ce qu'une porte PUBLIQUE lit d'une fiche — rien d'autre ne quitte la base. */
const personUnfurlSelect = {
  id: true,
  username: true,
  displayName: true,
  avatar: true,
  banner: true,
  bio: true,
  city: true,
  cityCircle: true,
  profileAccentColor: true,
  systemLanguage: true,
  regionalLanguage: true,
  customDestinationLanguage: true,
  isActive: true,
  deletedAt: true,
  deactivatedAt: true
} as const;

/** Se cacher de la recherche : illisible ⇒ « caché » (fail-closed). */
export async function hidesFromSearch(prisma: PrismaClient, userId: string): Promise<boolean> {
  try {
    return (await loadPrivacyPreferencesCached(prisma, [userId])).get(userId)?.hideProfileFromSearch === true;
  } catch {
    return true;
  }
}

export async function loadPersonUnfurlSource(prisma: PrismaClient, handle: string): Promise<PersonUnfurlSource | null> {
  const row = await prisma.user.findFirst({
    where: { username: { equals: handle, mode: 'insensitive' } },
    select: personUnfurlSelect
  });
  if (row === null) return null;
  return {
    id: String(row.id),
    username: row.username,
    displayName: row.displayName ?? null,
    avatar: row.avatar ?? null,
    banner: row.banner ?? null,
    bio: row.bio ?? null,
    city: row.city ?? null,
    cityCircle: row.cityCircle ?? null,
    profileAccentColor: row.profileAccentColor ?? null,
    systemLanguage: row.systemLanguage ?? null,
    regionalLanguage: row.regionalLanguage ?? null,
    customDestinationLanguage: row.customDestinationLanguage ?? null,
    isActive: row.isActive !== false,
    deletedAt: row.deletedAt ?? null,
    deactivatedAt: row.deactivatedAt ?? null,
    hidesFromSearch: await hidesFromSearch(prisma, String(row.id))
  };
}

const isNameable = (source: PersonUnfurlSource): boolean =>
  source.isActive && source.deletedAt === null && source.deactivatedAt === null && !source.hidesFromSearch;

/** La ville que lit un lecteur ANONYME — PUBLIC, la loi `servedCity`, nettoyée. */
const publicCity = (source: PersonUnfurlSource): string | null =>
  cleanUserText(servedCity(source, { isSelf: false, viewerLevel: 'PUBLIC' }), CITY_MAX);

export function composePersonUnfurl(params: {
  readonly source: PersonUnfurlSource | null;
  readonly handle: string;
  readonly acceptLanguage: string | undefined;
  readonly origin: string;
  readonly now: Date;
}): LinkUnfurl {
  const { source, handle, acceptLanguage, origin, now } = params;
  const generic = composeLinkUnfurl({ source: null, identifier: '', acceptLanguage, origin, now });
  if (source === null || !isPersonHandle(handle) || !isNameable(source)) return generic;

  const username = cleanUserText(source.username, NAME_MAX);
  const name = cleanUserText(source.displayName, NAME_MAX) ?? username;
  if (username === null || name === null) return generic;
  const person = name === username ? `@${username}` : `${name} (@${username})`;

  const lang = unfurlLanguage(null, acceptLanguage);
  const copy = UNFURL_COPY[lang];
  const bio = cleanUserText(source.bio, BIO_MAX);
  const city = publicCity(source);
  const about = [bio, city].filter((part): part is string => part !== null).join(SEPARATOR);
  const url = `${origin}/u/${encodeURIComponent(source.username)}`;
  const named: LinkUnfurl = {
    ...generic,
    lang,
    dir: copy.dir,
    locale: copy.locale,
    title: copy.personOnMeeshy(person),
    description: about.length > 0 ? about : copy.genericPromise,
    url,
    openUrl: `${url}?${LINK_UNFURL_OPEN_QUERY}`,
    linkLabel: copy.openProfile
  };

  const ogCard = personOgCard({ source, origin, theme: 'light' });
  if (ogCard === null) return named;
  return {
    ...named,
    imageUrl: publicMediaUrlFromEnv(personOgImageUrl({ card: ogCard })),
    imageAlt: name,
    imageMeta: { type: 'image/png', width: OG_FRAMES.wide.width, height: OG_FRAMES.wide.height },
    card: 'summary_large_image'
  };
}

export type PersonOgTheme = 'light' | 'dark';

/**
 * LA LISTE FERMÉE de ce que l'image composée d'une personne montre (#19396) : le niveau PUBLIC,
 * jamais la présence, le pays, le fuseau, ni la ville d'un autre cercle. Un champ que cette carte
 * n'a pas ne peut pas fuir ; l'empreinte (`personOgVersion`) la couvre en entier.
 */
export type PersonOgCard = {
  readonly userId: string;
  readonly name: string;
  readonly username: string;
  readonly bio: string | null;
  readonly city: string | null;
  readonly accent: string;
  /** L'avatar, par sa CLÉ de stockage : une adresse tierce n'en a pas, et rien ne part chercher. */
  readonly avatar: OgImageRef | null;
  readonly address: string;
  readonly profileUrl: string;
  /** Les langues de la fiche (#19373, niveau Public) : la liste ordonnée, sans dire quel rang chacune occupe. */
  readonly languages: readonly string[];
  readonly theme: PersonOgTheme;
};

/** À monter dès que le dessin change : toutes les empreintes changent avec elle. */
export const PERSON_OG_RECIPE = 1;

export function personOgCard(params: {
  readonly source: PersonUnfurlSource | null;
  readonly origin: string;
  readonly theme: PersonOgTheme;
}): PersonOgCard | null {
  const { source, origin, theme } = params;
  if (source === null || !isPersonHandle(source.username) || !isNameable(source)) return null;
  const username = source.username;
  const name = cleanUserText(source.displayName, NAME_MAX) ?? cleanUserText(username, NAME_MAX);
  if (name === null) return null;
  const key = storageKeyOfMediaUrl(source.avatar);
  const base = origin.replace(/\/+$/, '');
  return {
    userId: source.id,
    name,
    username,
    bio: cleanUserText(source.bio, BIO_MAX),
    city: publicCity(source),
    accent: servedProfileAccentColor(source.profileAccentColor) ?? authorAccentColor(source.id, name),
    avatar: key === null ? null : { key, width: null, height: null },
    address: `${base.replace(/^https?:\/\//i, '')}/@${username}`,
    profileUrl: `${base}/u/${encodeURIComponent(username)}`,
    languages: resolveUserLanguagesOrdered(source),
    theme
  };
}

export const personOgVersion = (card: PersonOgCard): string =>
  createHash('sha256').update(JSON.stringify({ recipe: PERSON_OG_RECIPE, card })).digest('hex').slice(0, 16);

/** L'adresse (relative à la passerelle) de l'image composée : la route, le thème, l'empreinte de ce qu'elle montre. */
export function personOgImageUrl(params: { readonly card: PersonOgCard }): string {
  const { card } = params;
  const theme = card.theme === 'dark' ? 'theme=dark&' : '';
  return `/api/v1/people/${encodeURIComponent(card.username)}/og.png?${theme}v=${personOgVersion(card)}`;
}
