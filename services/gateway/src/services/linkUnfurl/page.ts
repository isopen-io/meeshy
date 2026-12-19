/**
 * L'APERÇU D'UN LIEN DE CONVERSATION POUR LES ROBOTS (#9712) — ce qui part,
 * balise par balise.
 *
 * Décision : `services/gateway/decisions/2026-10-09-un-lien-de-conversation-se-deplie-chez-les-robots-d-apercu-par-la-passerelle-9712.md`.
 *
 * Ce module ne lit rien et ne décide pas qui a droit à quoi : il reçoit la
 * ligne du lien (ou son absence) et compose la page. Il ne sert que l'HÔTE qui
 * invite et le TITRE — ce que l'aperçu public du lien sert déjà à quiconque le
 * tient — jamais un message, un participant, une description ou un décompte
 * (#5561 : rien de la conversation ne part avant le choix).
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { escapeHtml } from '../../utils/sanitize';
import { RECIPIENT_LANG_SELECT, recipientLanguages, type RecipientLanguagePrefs } from '../../utils/recipient-language';
import { isConversationClosed } from '../messaging/conversationWriteAdmission';
import { isShareLinkOpen, shareLinkInviterOf, shareLinkWhereByIdentifier } from '../conversationCard';
import { UNFURL_COPY, unfurlLanguageOf, type UnfurlCopy, type UnfurlLanguage } from './catalog';

/** L'image de marque, générée une fois (`apps/web/scripts/generate-og-image.py`) et servie par l'image web. */
export const LINK_UNFURL_IMAGE = {
  path: '/og/invitation-v1.png',
  width: 1200,
  height: 630,
  type: 'image/png'
} as const;

/**
 * Le lien du corps, pour un HUMAIN que son agent ferait prendre pour un robot :
 * Traefik ne route jamais vers cette page une adresse qui porte `open=1`
 * (`!Query`, routeurs `*-unfurl`) — sans lui, le lien ramènerait à la même page.
 */
export const LINK_UNFURL_OPEN_QUERY = 'open=1';

const TITLE_MAX = 80;
const HOST_MAX = 40;
const DEFAULT_LANGUAGE: UnfurlLanguage = 'fr';

const UNFURLABLE_IDENTIFIER = /^[A-Za-z0-9_.-]{1,100}$/;

/**
 * Un identifiant de lien plausible : `linkId` (`mshy_…`), slug ou id de base. Tout le reste est inconnu.
 * Cent caractères au plus : au-delà, Fastify refuse le paramètre (`maxParamLength`) avant la route.
 */
export function isUnfurlableIdentifier(identifier: string): boolean {
  return UNFURLABLE_IDENTIFIER.test(identifier);
}

export type LinkUnfurlSource = {
  readonly linkId: string;
  readonly name: string | null;
  readonly isActive: boolean;
  readonly expiresAt: Date | null;
  readonly maxUses: number | null;
  readonly currentUses: number;
  /** Un lien borné à des plages d'adresses n'est pas PUBLIC (#10192) : son aperçu reste générique. */
  readonly allowedIpRanges: readonly string[];
  readonly conversation: {
    readonly title: string | null;
    readonly isActive: boolean;
    readonly closedAt: Date | null;
  };
  readonly creator: (RecipientLanguagePrefs & {
    readonly displayName: string | null;
    readonly username: string | null;
    readonly isActive: boolean;
    readonly deletedAt: Date | null;
  }) | null;
};

const linkUnfurlSelect = {
  linkId: true,
  name: true,
  isActive: true,
  expiresAt: true,
  maxUses: true,
  currentUses: true,
  allowedIpRanges: true,
  conversation: { select: { title: true, isActive: true, closedAt: true } },
  creator: {
    select: {
      displayName: true,
      username: true,
      isActive: true,
      deletedAt: true,
      ...RECIPIENT_LANG_SELECT
    }
  }
} as const;

export async function loadLinkUnfurlSource(prisma: PrismaClient, identifier: string): Promise<LinkUnfurlSource | null> {
  return prisma.conversationShareLink.findFirst({
    where: shareLinkWhereByIdentifier(identifier),
    select: linkUnfurlSelect
  });
}

export type LinkUnfurl = {
  readonly lang: UnfurlLanguage;
  readonly dir: 'ltr' | 'rtl';
  readonly locale: string;
  readonly title: string;
  readonly description: string;
  readonly url: string;
  readonly openUrl: string;
  readonly imageUrl: string;
  readonly imageAlt: string;
  readonly linkLabel: string;
  /**
   * Ce que la page SAIT de son image (#10559). Absent : l'image de marque et ses
   * dimensions. `null` : une image d'utilisateur, dont rien n'est annoncé.
   */
  readonly imageMeta?: UnfurlImageMeta | null;
  /** Absent : la grande carte. `summary` : une image carrée (un avatar). */
  readonly card?: 'summary' | 'summary_large_image';
  /** Absent : `website`. Un contenu publié est un `article`, une vidéo un `video.other` (#3673). */
  readonly ogType?: 'website' | 'article' | 'video.other';
  /** La vidéo qu'un robot sait jouer (#3673) : un fichier H.264, jamais un original qu'il ne lirait pas. */
  readonly video?: UnfurlVideo | null;
  /**
   * Le son qu'un robot embarque (#24427) : la porte `og.audio` de la passerelle, jamais le
   * fichier nu, et seulement quand le contenu se montre par un son.
   */
  readonly audio?: UnfurlAudio | null;
  /**
   * LA DÉCISION D'INDEXATION (#22422), fail-closed : seul `true` ouvre la page aux moteurs.
   * Absent ou `false` : `noindex, nofollow`. La balise et l'en-tête HTTP la lisent au même
   * endroit (`unfurlRobotsDirective`).
   */
  readonly indexable?: boolean;
  /**
   * La fin de vie d'un contenu éphémère (#22435) : une story indexée dit aux moteurs
   * quand la retirer (`unavailable_after`). Absent : le contenu ne s'éteint pas seul.
   */
  readonly availableUntil?: Date;
  /** L'adresse canonique du contenu que la page décrit — celle de sa nature, même dépliée par `/l/<jeton>`. */
  readonly canonicalUrl?: string;
  /** La seconde image, carrée, annoncée après la large. */
  readonly squareImage?: UnfurlImage;
  /** Ce qu'un `og:type=article` dit de plus : l'adresse de son auteur — jamais sa date (#22628). */
  readonly article?: { readonly authorUrl: string | null };
  /** Les données structurées (schema.org) de la page, posées en `application/ld+json`. */
  readonly structuredData?: Readonly<Record<string, unknown>>;
};

export type UnfurlImage = UnfurlImageMeta & { readonly url: string };

export const UNFURL_ROBOTS_INDEX = 'index, follow, max-image-preview:large';
export const UNFURL_ROBOTS_NOINDEX = 'noindex, nofollow';

/** Ce que la page dit aux moteurs, dans sa balise comme dans son en-tête `X-Robots-Tag`. */
export function unfurlRobotsDirective(unfurl: Pick<LinkUnfurl, 'indexable' | 'availableUntil'>): string {
  if (unfurl.indexable !== true) return UNFURL_ROBOTS_NOINDEX;
  if (unfurl.availableUntil === undefined) return UNFURL_ROBOTS_INDEX;
  return `${UNFURL_ROBOTS_INDEX}, unavailable_after: ${unfurl.availableUntil.toISOString()}`;
}

const JSON_LD_UNSAFE = /[<>&\u2028\u2029]/g;

/** Un JSON posé dans un `<script>` : rien n'y referme la balise ni n'ouvre un commentaire. */
export function inlineJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(JSON_LD_UNSAFE, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export type UnfurlImageMeta = { readonly type: string; readonly width: number; readonly height: number };

export type UnfurlVideo = {
  readonly url: string;
  readonly type: string;
  readonly width: number | null;
  readonly height: number | null;
  /** Sa durée, que `og:video:duration` et `video:duration` annoncent en secondes (#24427). */
  readonly durationMs?: number | null;
};

export type UnfurlAudio = { readonly url: string; readonly type: string };

/** Une durée annoncée en secondes entières : jamais sous une seconde, jamais une valeur illisible. */
export function durationSeconds(durationMs: number | null | undefined): string | null {
  return durationMs !== null && durationMs !== undefined && Number.isFinite(durationMs) && durationMs >= 1000
    ? String(Math.round(durationMs / 1000))
    : null;
}

const LINE_BREAKS = /[\t\n\r\f\v\u2028\u2029]+/g;
const INVISIBLE_CONTROLS = /[\p{Cc}\u115F\u1160\u3164\uFFA0]/gu;
const FORMAT_CHARACTERS = /\p{Cf}/gu;
const ZERO_WIDTH_JOINER = '\u200D';

/**
 * Un texte saisi par un utilisateur, prêt à entrer dans une balise : sans
 * caractère de contrôle, de format (marques et isolats de direction, qui
 * retourneraient l'affichage de l'aperçu entier, espaces de largeur nulle,
 * étiquettes) ni remplisseur invisible, espaces resserrés, tronqué. Seul le
 * liant de largeur nulle survit, qui compose les émojis — et un texte qui n'est
 * fait que de lui ne nomme rien. L'échappement HTML vient APRÈS, au rendu.
 */
export function cleanUserText(text: string | null | undefined, max: number): string | null {
  const cleaned = (text ?? '')
    .replace(LINE_BREAKS, ' ')
    .replace(INVISIBLE_CONTROLS, '')
    .replace(FORMAT_CHARACTERS, (character) => (character === ZERO_WIDTH_JOINER ? character : ''))
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.split(ZERO_WIDTH_JOINER).join('').trim().length === 0) return null;
  const codePoints = Array.from(cleaned);
  return codePoints.length <= max ? cleaned : `${codePoints.slice(0, max - 1).join('').trimEnd()}…`;
}

/** Les langues de l'`Accept-Language`, de la plus à la moins demandée. */
export function acceptedLanguages(header: string | undefined): readonly string[] {
  return (header ?? '')
    .split(',')
    .map((entry, index) => {
      const [tag = '', ...params] = entry.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const weight = q === undefined ? 1 : Number.parseFloat(q.slice(2));
      return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
    })
    .filter((entry) => entry.tag.length > 0 && entry.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.index - b.index)
    .map((entry) => entry.tag);
}

const firstServed = (codes: readonly string[]): UnfurlLanguage | null =>
  codes.map(unfurlLanguageOf).find((language): language is UnfurlLanguage => language !== null) ?? null;

/**
 * La langue de l'aperçu : celle de l'HÔTE — la descente de son Prisme, au
 * premier rang que le catalogue sert. Sans hôte ni rang servi, la langue que le
 * robot demande, puis le français.
 */
export function unfurlLanguage(creator: RecipientLanguagePrefs | null, acceptLanguage: string | undefined): UnfurlLanguage {
  return firstServed(recipientLanguages(creator)) ?? firstServed(acceptedLanguages(acceptLanguage)) ?? DEFAULT_LANGUAGE;
}

/**
 * Un lien dont l'aperçu NOMME son titre et son hôte : ouvert (actif, non échu,
 * non épuisé, conversation non close) ET public — aucune plage d'adresses ne le
 * borne (#10192). Tout autre lien rend l'aperçu générique.
 */
const isPublicAndOpen = (source: LinkUnfurlSource, now: Date): boolean =>
  isShareLinkOpen(source, now) && !isConversationClosed(source.conversation) && source.allowedIpRanges.length === 0;

/** L'hôte que l'invitation NOMME : un compte actif, non supprimé, dont le nom (sinon le pseudo) se lit une fois nettoyé. */
function nameableHost(creator: LinkUnfurlSource['creator']): string | null {
  if (!creator || creator.deletedAt) return null;
  const inviter = shareLinkInviterOf({
    ...creator,
    displayName: cleanUserText(creator.displayName, HOST_MAX),
    username: cleanUserText(creator.username, HOST_MAX)
  });
  return inviter?.displayName ?? null;
}

function invitationTitle(copy: UnfurlCopy, host: string | null, title: string | null): string {
  if (host && title) return copy.hostInvitesTo(host, title);
  if (host) return copy.hostInvites(host);
  if (title) return copy.joinTitle(title);
  return copy.genericTitle;
}

export function composeLinkUnfurl(params: {
  readonly source: LinkUnfurlSource | null;
  readonly identifier: string;
  readonly acceptLanguage: string | undefined;
  readonly origin: string;
  readonly now: Date;
}): LinkUnfurl {
  const { source, identifier, acceptLanguage, origin, now } = params;
  const live = source !== null && isUnfurlableIdentifier(identifier) && isPublicAndOpen(source, now) ? source : null;
  const host = live ? nameableHost(live.creator) : null;
  const lang = unfurlLanguage(host ? live?.creator ?? null : null, acceptLanguage);
  const copy = UNFURL_COPY[lang];
  const shared = {
    lang,
    dir: copy.dir,
    locale: copy.locale,
    imageUrl: `${origin}${LINK_UNFURL_IMAGE.path}`,
    imageAlt: copy.imageAlt
  };

  if (!live) {
    return { ...shared, title: copy.genericTitle, description: copy.genericPromise, url: `${origin}/`, openUrl: `${origin}/`, linkLabel: copy.openMeeshy };
  }

  const title = cleanUserText(live.conversation.title, TITLE_MAX) ?? cleanUserText(live.name, TITLE_MAX);
  return {
    ...shared,
    title: invitationTitle(copy, host, title),
    description: copy.invitationPromise,
    url: `${origin}/chat/${encodeURIComponent(identifier)}`,
    openUrl: `${origin}/chat/${encodeURIComponent(identifier)}?${LINK_UNFURL_OPEN_QUERY}`,
    linkLabel: copy.openInvitation
  };
}

type MetaTag = readonly [attribute: 'name' | 'property', key: string, value: string];

const videoDurationTags = (seconds: string | null): readonly MetaTag[] =>
  seconds === null ? [] : [['property', 'og:video:duration', seconds], ['property', 'video:duration', seconds]];

export function renderLinkUnfurlPage(unfurl: LinkUnfurl): string {
  const imageMeta = unfurl.imageMeta === undefined ? LINK_UNFURL_IMAGE : unfurl.imageMeta;
  const imageTags: readonly MetaTag[] = imageMeta === null
    ? []
    : [
        ['property', 'og:image:type', imageMeta.type],
        ['property', 'og:image:width', String(imageMeta.width)],
        ['property', 'og:image:height', String(imageMeta.height)]
      ];
  const video = unfurl.video ?? null;
  const videoTags: readonly MetaTag[] = video === null
    ? []
    : [
        ['property', 'og:video', video.url],
        ['property', 'og:video:secure_url', video.url],
        ['property', 'og:video:type', video.type],
        ...(video.width !== null && video.height !== null
          ? [['property', 'og:video:width', String(video.width)], ['property', 'og:video:height', String(video.height)]] as const
          : []),
        ...videoDurationTags(durationSeconds(video.durationMs))
      ];
  const audio = unfurl.audio ?? null;
  const audioTags: readonly MetaTag[] = audio === null
    ? []
    : [
        ['property', 'og:audio', audio.url],
        ['property', 'og:audio:secure_url', audio.url],
        ['property', 'og:audio:type', audio.type]
      ];
  const square = unfurl.squareImage;
  const squareTags: readonly MetaTag[] = square === undefined
    ? []
    : [
        ['property', 'og:image', square.url],
        ['property', 'og:image:type', square.type],
        ['property', 'og:image:width', String(square.width)],
        ['property', 'og:image:height', String(square.height)],
        ['property', 'og:image:alt', unfurl.imageAlt]
      ];
  const article = (unfurl.ogType ?? 'website') === 'article' ? unfurl.article : undefined;
  const articleTags: readonly MetaTag[] = [
    ...(article?.authorUrl ? [['property', 'article:author', article.authorUrl] as const] : [])
  ];
  const tags: readonly MetaTag[] = [
    ['name', 'description', unfurl.description],
    ['name', 'robots', unfurlRobotsDirective(unfurl)],
    ['property', 'og:type', unfurl.ogType ?? 'website'],
    ['property', 'og:site_name', 'Meeshy'],
    ['property', 'og:locale', unfurl.locale],
    ['property', 'og:title', unfurl.title],
    ['property', 'og:description', unfurl.description],
    ['property', 'og:url', unfurl.url],
    ['property', 'og:image', unfurl.imageUrl],
    ...imageTags,
    ['property', 'og:image:alt', unfurl.imageAlt],
    ...squareTags,
    ...articleTags,
    ...videoTags,
    ...audioTags,
    ['name', 'twitter:card', unfurl.card ?? 'summary_large_image'],
    ['name', 'twitter:title', unfurl.title],
    ['name', 'twitter:description', unfurl.description],
    ['name', 'twitter:image', unfurl.imageUrl],
    ['name', 'twitter:image:alt', unfurl.imageAlt]
  ];
  const head = tags.map(([attribute, key, value]) => `<meta ${attribute}="${key}" content="${escapeHtml(value)}">`);
  return [
    '<!doctype html>',
    `<html lang="${unfurl.lang}" dir="${unfurl.dir}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(unfurl.title)}</title>`,
    ...(unfurl.canonicalUrl === undefined ? [] : [`<link rel="canonical" href="${escapeHtml(unfurl.canonicalUrl)}">`]),
    ...head,
    ...(unfurl.structuredData === undefined ? [] : [`<script type="application/ld+json">${inlineJsonLd(unfurl.structuredData)}</script>`]),
    '</head>',
    '<body style="font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1rem;line-height:1.5">',
    `<h1>${escapeHtml(unfurl.title)}</h1>`,
    `<p>${escapeHtml(unfurl.description)}</p>`,
    `<p><a href="${escapeHtml(unfurl.openUrl)}">${escapeHtml(unfurl.linkLabel)}</a></p>`,
    '</body>',
    '</html>',
    ''
  ].join('\n');
}
