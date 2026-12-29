import type { Message } from '@/lib/api/types';

/**
 * `m+jeton` et `…/l/jeton` disent à Meeshy qui ouvre quoi. Le texte se lit de gauche à droite, comme l'app en fait des
 * liens : du code, un e-mail ou l'adresse d'un autre domaine passent en entier, sans changer. Une adresse s'arrête avant
 * une marque d'emphase collée à un autre lien ; sans `https://`, elle s'arrête aussi à son nom de domaine, sauf si `/`, `?`
 * ou `#` la suit (`KernelKeptLinks` d'iOS et d'Android, mêmes morceaux, mêmes cas : `kernel-kept-links.vectors.json`).
 */
const { raw } = String;
const CODE = /(?:^|\n)[ \t]{0,3}```[ \t]*[\w+#.-]*[ \t]*(?=\n)[\s\S]*?(?:\n[ \t]{0,3}```[ \t]*(?=\n|$)|$)|`[^`\n]+`/.source;
const CLOSING = raw`(?:\*+|~~+|__+)(?:m\+|https?://|www\.)`;
const LABEL = raw`[A-Za-z0-9-]*(?:(?!${CLOSING})_[A-Za-z0-9-]*)*`;
const DOMAIN = raw`(?=[A-Za-z0-9_-])${LABEL}(?:\.(?=[A-Za-z0-9_-])${LABEL})+`;
const EMAIL = raw`(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+@${DOMAIN}`;
const HTTP = raw`(?:(?<![@A-Za-z0-9_])|(?<=__))https?://`;
const WWW = raw`(?:(?<![\p{L}\p{N}_./@-])|(?<=__))www\.`;
const MEESHY = raw`(?:[A-Za-z0-9-]+\.)*[mM][eE][eE][sS][hH][yY]\.[mM][eE]\.?(?::[0-9]+)?/[lL]/`;
const TOKEN = raw`(${LABEL}(?<=[A-Za-z0-9]))`;
const AFTER = raw`(?:(?=[/?#])[A-Za-z0-9.:/?#@!$&'+,;=%-]*(?:(?!${CLOSING})_[A-Za-z0-9.:/?#@!$&'+,;=%-]*)*(?<=[A-Za-z0-9/=&%+$-]))?`;
const REST = raw`[A-Za-z0-9.:/?#@!$&'+,;=%-]*(?:(?!${CLOSING})[*_~][A-Za-z0-9.:/?#@!$&'+,;=%-]*)*`;
const TAIL = raw`${REST}(?:(?:\(${REST}\)|\[${REST}\])${REST})*`;
const TRACKED = raw`(?:${HTTP}(?:[A-Za-z0-9_.~!$&'+,;=:%-]*@)?|${WWW})${MEESHY}${TOKEN}${AFTER}`;
const SHORT = raw`(?<![A-Za-z0-9])m\+${TOKEN}`;
const OTHER = raw`(?:${HTTP}${TAIL}|${WWW}${DOMAIN}(?:(?=[/?#])${TAIL})?)`;

const LINKS = new RegExp([CODE, EMAIL, TRACKED, SHORT, OTHER].join('|'), 'gu');

/** La copie porte l'adresse d'origine ; un jeton inconnu reste écrit. */
export const linkRestorer = ({ trackingLinks = [] }: Pick<Message, 'trackingLinks'>): ((text: string) => string) => {
  const addresses = new Map(trackingLinks.map(({ token, url }) => [token, url]));
  return (text) =>
    addresses.size === 0 ? text : text.replaceAll(LINKS, (link: string, inUrl?: string, short?: string) => addresses.get(inUrl ?? short ?? '') ?? link);
};

/** Un lien suivi resté inconnu : rien de ce texte ne s'ouvre. */
export const tracksLinks = (text: string): boolean => [...text.matchAll(LINKS)].some(([, inUrl, short]) => (inUrl ?? short) !== undefined);
