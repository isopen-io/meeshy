import type { Message } from '@/lib/api/types';

/** `m+jeton` et `…/l/jeton` disent à Meeshy qui ouvre quoi (`KernelKeptLinks` d'iOS). */
const TRACKED = /(?:https?:\/\/[^\s/()[\]]+\/l\/|\bm\+)([A-Za-z0-9_-]+)/;

/** La copie porte l'adresse d'origine ; un jeton inconnu reste écrit. */
export const linkRestorer = ({ trackingLinks = [] }: Pick<Message, 'trackingLinks'>): ((text: string) => string) => {
  const addresses = new Map(trackingLinks.map(({ token, url }) => [token, url]));
  return (text) => (addresses.size === 0 ? text : text.replaceAll(new RegExp(TRACKED, 'g'), (link, token: string) => addresses.get(token) ?? link));
};

/** Un lien suivi resté inconnu : rien de ce texte ne s'ouvre. */
export const tracksLinks = (text: string): boolean => TRACKED.test(text);
