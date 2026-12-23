/**
 * **UN LIEN S'IMAGE** (#25964) — LOI PURE à trois miroirs, vecteurs
 * `packages/shared/fixtures/imager/link.vectors.json`.
 *
 * Le premier lien d'un texte se peint à part — pastille, carte, bannière, fond —
 * ou reste écrit dans le texte. Un contenu MEESHY s'offre d'abord en `content`, la
 * carte qu'il a dans une conversation et sur une scène. Peint à part, il QUITTE le texte : la même
 * adresse ne s'affiche jamais deux fois. La bannière et le fond demandent une
 * image d'aperçu ; sans elle, la carte prend le relais.
 *
 * « Lien » est ici une ADRESSE. Le trait entre la citation et la réponse est la
 * « liaison » (`CardLinkId`).
 */
export const CARD_LINK_FORMS = ['content', 'text', 'chip', 'card', 'banner', 'backdrop'] as const;
export type CardLinkForm = (typeof CARD_LINK_FORMS)[number];
/** La carte de contenu Meeshy ; un lien externe la rend en carte. */
export const DEFAULT_LINK_FORM: CardLinkForm = 'content';

export const CARD_LINK_PLACES = ['above', 'below'] as const;
export type CardLinkPlace = (typeof CARD_LINK_PLACES)[number];
export const DEFAULT_LINK_PLACE: CardLinkPlace = 'below';

export type CardWebLink = {
  readonly url: string;
  /** L'hôte, en minuscules, sans « www. » ; son port s'il en a un. */
  readonly host: string;
  /** L'hôte et le chemin, sans requête ni ancre — ce qui se lit. */
  readonly address: string;
  /** Le texte une fois le lien retiré. */
  readonly words: string;
};

const CANDIDATE = /(?:https?:\/\/|www\.)[^\s<>"«»]+/i;
const TRAILING = /[.,;:!?…'’*_~]$/;
const CLOSING: Readonly<Record<string, string>> = { ')': '(', ']': '[', '}': '{' };

/** Retire du bout ce qui appartient à la phrase : sa ponctuation, et une fermeture que l'adresse n'a pas ouverte. */
function trimmedUrl(raw: string): string {
  const last = raw.slice(-1);
  const opening = CLOSING[last];
  const orphan = opening !== undefined && raw.split(last).length > raw.split(opening).length;
  return orphan || TRAILING.test(raw) ? trimmedUrl(raw.slice(0, -1)) : raw;
}

/** Recolle la phrase autour du lien retiré : la ponctuation qui suivait se colle au mot d'avant, le libellé d'un lien markdown reste. */
function seam(before: string, after: string): string {
  const label = after.startsWith(')') ? /\[([^\]\n]+)\]\($/.exec(before) : null;
  if (label !== null) return `${before.slice(0, label.index)}${label[1]}${after.slice(1)}`;
  if (after.startsWith(')') && before.endsWith('(')) return `${before.slice(0, -1)}${after.slice(1)}`;
  return /^[,.;:!?…]/.test(after) ? `${before.replace(/[ \t]+$/, '')}${after}` : `${before}${after}`;
}

const wordsWithout = (before: string, after: string): string =>
  seam(before, after)
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

export function cardLinkOf(text: string): CardWebLink | null {
  const match = CANDIDATE.exec(text);
  if (match === null) return null;
  const raw = trimmedUrl(match[0]);
  const url = /^www\./i.test(raw) ? `https://${raw}` : raw;
  const parts = /^https?:\/\/([^/?#]+)([^?#]*)/i.exec(url);
  const authority = parts?.[1]?.split('@').pop();
  if (authority === undefined || authority === '') return null;
  const host = authority.toLowerCase().replace(/^www\./, '');
  const path = (parts?.[2] ?? '').replace(/\/+$/, '');
  return { url, host, address: `${host}${path}`, words: wordsWithout(text.slice(0, match.index), text.slice(match.index + raw.length)) };
}

export type LinkPreviewFacts = { readonly image: boolean; readonly backdropTaken: boolean; /** L'aperçu est un contenu Meeshy public, lu. */ readonly content: boolean };

export function offeredLinkForms({ image, backdropTaken, content }: LinkPreviewFacts): readonly CardLinkForm[] {
  return CARD_LINK_FORMS.filter((form) => (form === 'content' ? content : form === 'banner' ? image : form === 'backdrop' ? image && !backdropTaken : true));
}

/** La forme qui se peint : celle voulue, sinon la carte. */
export const paintedLinkForm = (wanted: CardLinkForm, facts: LinkPreviewFacts): CardLinkForm => (offeredLinkForms(facts).includes(wanted) ? wanted : 'card');

/** Le texte que la carte peint — `null` : aucun. */
export function paintedText(
  text: string,
  options: { readonly form: CardLinkForm; readonly textHidden: boolean; readonly linkHidden: boolean },
): string | null {
  const link = cardLinkOf(text);
  const written = (value: string): string | null => (value.trim() === '' ? null : value);
  if (link === null) return options.textHidden ? null : written(text);
  if (options.linkHidden || options.form !== 'text') return options.textHidden ? null : written(link.words);
  return options.textHidden ? link.url : text;
}

export type CardLinkPreview = { readonly title: string | null; readonly description: string | null };
export type CardLinkFace = { readonly title: string; readonly detail: string | null; readonly host: string; readonly monogram: string };

const nonBlank = (value: string | null | undefined): string | null => (value === null || value === undefined || value.trim() === '' ? null : value.trim());

/** Ce que le lien écrit : son titre d'aperçu, sinon son hôte et son adresse — jamais deux fois la même chaîne. */
export function cardLinkFace(link: Pick<CardWebLink, 'host' | 'address'>, preview: CardLinkPreview | null): CardLinkFace {
  const title = nonBlank(preview?.title);
  const summary = nonBlank(preview?.description);
  const address = title === null && link.address !== link.host ? link.address : null;
  return { title: title ?? link.host, detail: summary ?? address, host: link.host, monogram: link.host.slice(0, 1).toUpperCase() };
}
