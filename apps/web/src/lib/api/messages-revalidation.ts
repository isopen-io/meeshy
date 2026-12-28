import type { QueryClient } from '@tanstack/react-query';
import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';

import { timeOf, type MessagesInfiniteData, type MessagesPage } from './messages-pages';
import { coversThreadLanguages, languagesStamp } from './thread-languages';
import type { Message } from './types';

/**
 * **REVALIDER UN FIL, C'EST RELIRE SA PAGE 1** (#18918, WEB-09 volet fil).
 *
 * Une requête infinie que TanStack relit (réveil, reconnexion, retour sur
 * l'écran) refait TOUTES ses pages, en séquence — environ une seconde chacune
 * (#9637) : un groupe remonté sur huit pages en coûtait huit à chaque retour.
 * La page 1 suffit, recollée à `pages[0]` : ce que le fil tenait déjà d'AVANT
 * elle reste, et les pages plus anciennes sont reprises du cache, sans réseau,
 * pendant la même relecture — motif du delta de la liste (`conversations.ts`).
 * Elles sont lues au moment où la relecture les demande : ce que le temps réel
 * y a écrit entre-temps est dedans, et le journal des écritures vives rejoue
 * le reste sur la réponse.
 *
 * Le recollage n'a lieu que s'il ne laisse AUCUN TROU : la page servie doit
 * recouvrir le présent tenu (son plus ancien message n'est pas plus récent que
 * le dernier message connu du serveur dans `pages[0]`, ni plus ancien que le
 * premier). Plus d'une page arrivée pendant l'absence, un fil d'une seule page
 * ou entièrement servi : la relecture redevient complète, comme avant. Et une
 * relecture qui DOIT tout relire — un historique vidé, des messages restaurés,
 * une suppression de masse incertaine — le demande (`requestFullThreadRead`).
 *
 * Et il n'a lieu qu'entre pages lues dans les MÊMES langues (#26651) : une page
 * tenue à qui manque une langue que le lecteur demande désormais ne porte pas
 * ses traductions, et la reprendre du cache les lui refuserait pour de bon. La
 * décision se lit sur les pages elles-mêmes : elle survit à une relecture
 * interrompue comme à un rechargement.
 */
export type StitchedPresent = {
  readonly first: MessagesPage;
};

const isUnconfirmedLocal = (message: { readonly id: string }): boolean => (message as { readonly clientMessageId?: string }).clientMessageId === message.id;

export function stitchedPresent(cached: MessagesInfiniteData | undefined, served: MessagesPage): StitchedPresent | null {
  if (cached === undefined || !Array.isArray(cached.pages) || cached.pages.length < 2 || !served.hasOlder) return null;
  if (!cached.pages.every((page) => coversThreadLanguages(page.languages, served.languages))) return null;
  const present = cached.pages[0];
  const oldestServed = served.messages[0];
  const newestKnown = present === undefined ? undefined : [...present.messages].reverse().find((m) => !isUnconfirmedLocal(m));
  const oldestPresent = present?.messages[0];
  if (present === undefined || present.nextCursor === null || oldestServed === undefined || newestKnown === undefined || oldestPresent === undefined) return null;
  const from = timeOf(oldestServed.createdAt);
  if (from > timeOf(newestKnown.createdAt) || from < timeOf(oldestPresent.createdAt)) return null;

  const servedIds = new Set(served.messages.map((m) => m.id));
  const kept = present.messages.filter((m) => timeOf(m.createdAt) < from && !servedIds.has(m.id));
  return { first: { messages: [...kept, ...served.messages], hasOlder: present.hasOlder, nextCursor: present.nextCursor, ...languagesStamp(served.languages) } };
}

/**
 * **UNE RELECTURE NE RETIRE PAS À UNE RANGÉE L'IDENTITÉ QUE LE FIL LUI CONNAÎT**
 * (#25130). La clé de rangée est `clientMessageId ?? id` (`threadRowKeyOf`,
 * `lib/view/use-arrival-motion.ts`) : rangée React, virtualiseur, règle
 * d'arrivée. La passerelle redit cette clé à son auteur, et à lui seul
 * (`servedClientMessageId`) — mais une réponse qui la tait, ou qui en sert une
 * autre pour le même message (lecteur non résolu, passerelle antérieure, ligne
 * dédoublonnée sous la clé d'un envoi précédent), ferait passer la rangée de
 * `cid_…` à son id serveur : démontée, remontée, son entrée rejouée.
 *
 * Pour un même id serveur, la clé tenue par le cache est donc gardée. Une
 * rangée que le cache ne connaît pas, ou qu'il connaît sans clé, reste telle
 * que servie ; une page où rien ne change est rendue telle quelle.
 */
type Keyed = { readonly id: string; readonly clientMessageId?: string | null };

const knownRowKeys = (cached: MessagesInfiniteData): ReadonlyMap<string, string> =>
  new Map(
    cached.pages.flatMap((page) =>
      page.messages.flatMap((message): readonly (readonly [string, string])[] => {
        const { id, clientMessageId } = message as Keyed;
        return typeof clientMessageId === 'string' && clientMessageId !== id ? [[id, clientMessageId]] : [];
      }),
    ),
  );

export function withKnownRowKeys(cached: MessagesInfiniteData | undefined, served: MessagesPage): MessagesPage {
  if (cached === undefined || !Array.isArray(cached.pages)) return served;
  const known = knownRowKeys(cached);
  if (!served.messages.some((message) => known.has(message.id) && (message as Keyed).clientMessageId !== known.get(message.id))) return served;
  return {
    ...served,
    messages: served.messages.map((message) => {
      const key = known.get(message.id);
      return key === undefined || (message as Keyed).clientMessageId === key ? message : { ...message, clientMessageId: key };
    }),
  };
}

/**
 * **UNE RELECTURE NE RETIRE QUE LES LANGUES QU'ELLE A DEMANDÉES** (#26651) — une page filtrée ne dit rien des autres : une
 * version que le fil tient hors de sa liste (lue par la feuille de traduction, arrivée en direct) reste sous sa rangée tant
 * que le texte n'a pas changé. Une langue demandée et absente de la réponse, elle, n'existe plus.
 */
export function withUnaskedLanguages(cached: MessagesInfiniteData | undefined, served: MessagesPage): MessagesPage {
  const asked = served.languages?.split(',');
  if (asked === undefined || cached === undefined || !Array.isArray(cached.pages)) return served;
  const known = new Map(cached.pages.flatMap((page) => page.messages.map((message) => [message.id, message] as const)));
  const unaskedOf = (message: Message): Message['translations'] => {
    const held = known.get(message.id);
    if (held === undefined || held.content !== message.content) return [];
    const answered = [...asked, ...(message.translations ?? []).map(({ targetLanguage }) => targetLanguage)];
    return (held.translations ?? []).filter(({ targetLanguage }) => !answered.some((language) => isSameLanguage(language, targetLanguage)));
  };
  return {
    ...served,
    messages: served.messages.map((message) => {
      const unasked = unaskedOf(message);
      return unasked.length === 0 ? message : { ...message, translations: [...(message.translations ?? []), ...unasked] };
    }),
  };
}

type Revalidation = 'stitched' | 'full';

/** La relecture en cours de chaque fil, par client : recollée, ou complète. */
const revalidations = new WeakMap<QueryClient, Map<string, Revalidation>>();
/** Les fils dont la prochaine relecture doit tout relire. */
const fullReadsRequested = new WeakMap<QueryClient, Set<string>>();

const modesOf = (client: QueryClient): Map<string, Revalidation> => {
  const modes = revalidations.get(client) ?? new Map<string, Revalidation>();
  revalidations.set(client, modes);
  return modes;
};

/** La prochaine relecture de ce fil relira toutes ses pages. */
export function requestFullThreadRead(client: QueryClient, conversationId: string): void {
  const requested = fullReadsRequested.get(client) ?? new Set<string>();
  fullReadsRequested.set(client, requested);
  requested.add(conversationId);
}

/**
 * La page 1 d'une lecture du fil : recollée au présent tenu quand c'est sans
 * trou et qu'aucune relecture complète n'est demandée, servie telle quelle
 * sinon. Elle fixe le régime des pages suivantes de la même lecture.
 */
export function firstThreadPage(params: {
  readonly client: QueryClient | undefined;
  readonly conversationId: string;
  readonly cached: MessagesInfiniteData | undefined;
  readonly served: MessagesPage;
}): MessagesPage {
  const { client, conversationId, cached, served } = params;
  if (client === undefined) return served;
  const full = fullReadsRequested.get(client)?.delete(conversationId) === true;
  const stitched = full ? null : stitchedPresent(cached, served);
  modesOf(client).set(conversationId, stitched === null ? 'full' : 'stitched');
  return stitched?.first ?? served;
}

/**
 * Une page plus ancienne d'une relecture RECOLLÉE, reprise du cache : celle que
 * ce curseur avait demandée. Une page jamais chargée (une page suivante
 * demandée au défilement) n'y est pas, et part au réseau.
 */
export function cachedOlderThreadPage(params: {
  readonly client: QueryClient | undefined;
  readonly conversationId: string;
  readonly cached: MessagesInfiniteData | undefined;
  readonly cursor: string;
}): MessagesPage | undefined {
  const { client, conversationId, cached, cursor } = params;
  if (client === undefined || revalidations.get(client)?.get(conversationId) !== 'stitched') return undefined;
  if (cached === undefined || !Array.isArray(cached.pages)) return undefined;
  const after = cached.pages.findIndex((page) => page.nextCursor === cursor);
  return after === -1 ? undefined : cached.pages[after + 1];
}
