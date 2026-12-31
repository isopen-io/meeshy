import type { QueryClient } from '@tanstack/react-query';
import { normalizeLanguageForDedup } from '@meeshy/shared/utils/language-normalize';
import { createStore } from 'zustand/vanilla';

import { mayPersistConversationContent } from '@/lib/end-to-end-regime-ledger';
import { currentInterfaceLanguage, subscribeInterfaceLanguage } from '@/lib/interface-language';
import { resolveReaderLanguages } from '@/lib/reader';

import { currentDeviceLocale, httpTransport } from './client';
import type { HttpTransport } from './http';
import { sessionStore, type SessionState } from './session';

/**
 * **LES LANGUES QU'UNE FENÊTRE DE MESSAGES DEMANDE** (`?languages=`, #26651) —
 * miroir de `ReaderPrism.requested` (iOS). La passerelle ne joint alors que ces
 * traductions-là, texte, transcriptions et pistes audio.
 *
 * Tout ce que la personne sait lire, dans l'ordre de son Prisme, puis la langue
 * de son interface (la cible de « Voir en … »), puis les langues qu'elle a
 * demandées d'un geste sur un message de cette conversation. Ce n'est pas ce
 * qu'un écran montre sans geste (`displayPrism`, vide par défaut) : le filtre
 * borne ce que la passerelle joint, jamais ce qui s'affiche.
 *
 * `null` : pas de compte. Un invité ne peut rien redemander (les demandes de
 * traduction appartiennent à un compte) : sa fenêtre part sans filtre, comme
 * avant, et la feuille des langues garde tout ce qui existe.
 */
export type ThreadLanguages = readonly string[] | null;

/** Ce que la passerelle lit d'une liste (`parseLanguageFilterParam`) : la suite serait ignorée. */
const SERVED_LIMIT = 20;

export function requestedThreadLanguages(input: {
  readonly readerLanguages: readonly string[];
  readonly interfaceLanguage: string;
  readonly asked: readonly string[];
}): readonly string[] {
  const all = [...input.readerLanguages, input.interfaceLanguage, ...input.asked].map((language) => normalizeLanguageForDedup(language.trim()));
  return [...new Set(all.filter((language) => language !== ''))].slice(0, SERVED_LIMIT);
}

export function threadLanguagesOf(reader: {
  readonly session: SessionState;
  readonly deviceLocale: string | null;
  readonly interfaceLanguage: string;
  readonly asked: readonly string[];
}): ThreadLanguages {
  if (reader.session.status !== 'authenticated') return null;
  return requestedThreadLanguages({
    readerLanguages: resolveReaderLanguages({ source: 'gateway', session: reader.session, deviceLocale: reader.deviceLocale }),
    interfaceLanguage: reader.interfaceLanguage,
    asked: reader.asked,
  });
}

/**
 * LES LANGUES DEMANDÉES D'UN GESTE, par ce compte, conversation par
 * conversation, tant que l'app est ouverte — la plus récente d'abord. Sans
 * elles, une traduction lue hors du Prisme disparaîtrait à la relecture
 * suivante du fil, et une traduction déjà en base ne reviendrait jamais : la
 * demande n'en porte pas le texte, le fil le relit.
 */
export const askedThreadLanguageStore = createStore<{ readonly identity: string | null; readonly byConversation: Readonly<Record<string, readonly string[]>> }>(() => ({
  identity: null,
  byConversation: {},
}));

const askedBy = (session: SessionState): Readonly<Record<string, readonly string[]>> => {
  const asked = askedThreadLanguageStore.getState();
  return session.status === 'authenticated' && asked.identity === session.user.id ? asked.byConversation : {};
};

/**
 * Les langues que les fenêtres de cette conversation demandent ; sans conversation, celles du compte. Un fil chiffré de bout
 * en bout part sans filtre (#26684) : personne ne retraduira ses messages d'avant, il garde tout ce qui en existe.
 */
export function currentThreadLanguages(conversationId?: string): ThreadLanguages {
  if (conversationId !== undefined && !mayPersistConversationContent(conversationId)) return null;
  const { session } = sessionStore.getState();
  const asked = conversationId === undefined ? [] : (askedBy(session)[conversationId] ?? []);
  return threadLanguagesOf({ session, deviceLocale: currentDeviceLocale(), interfaceLanguage: currentInterfaceLanguage(), asked });
}

/**
 * La personne veut lire un message de cette conversation dans cette langue : ses fenêtres la demandent désormais. Rien ne se
 * relit pour autant : la demande de traduction sait ce qui manque, et le relit alors (`translation/requests.ts`). La langue
 * d'origine d'un message ne passe pas par ici.
 */
export function askThreadLanguage(conversationId: string, language: string): void {
  const { session } = sessionStore.getState();
  if (session.status !== 'authenticated') return;
  const asked = normalizeLanguageForDedup(language.trim());
  if (asked === '' || (currentThreadLanguages(conversationId) ?? []).includes(asked)) return;
  const kept = askedBy(session);
  askedThreadLanguageStore.setState({ identity: session.user.id, byConversation: { ...kept, [conversationId]: [asked, ...(kept[conversationId] ?? [])].slice(0, SERVED_LIMIT) } });
}

/**
 * Les langues de la session, pour le transport de l'application et lui seul :
 * un témoin qui pose son propre transport lit sans filtre, sauf à poser son
 * port (`ConversationsDeps.threadLanguages`) — la règle de `readListRows`.
 */
export const sessionThreadLanguages = (transport: HttpTransport, conversationId: string): ThreadLanguages =>
  transport === httpTransport ? currentThreadLanguages(conversationId) : null;

/**
 * **LA LISTE ENTRE DANS LA CLÉ DE LA LECTURE** — chaque page tenue porte la
 * liste dans laquelle elle a été lue (`MessagesPage.languages`), telle
 * qu'envoyée. La clé TanStack du fil ne bouge pas : le temps réel, les envois
 * et le cache gardé sur l'appareil y écrivent par quarante sites, et un fil
 * déjà peint ne doit pas repasser par un squelette.
 */
export const threadLanguagesKey = (languages: ThreadLanguages): string | undefined => (languages === null || languages.length === 0 ? undefined : languages.join(','));

export const languagesStamp = (languages: string | undefined): { readonly languages?: string } => (languages === undefined ? {} : { languages });

/**
 * Une page lue dans `held` vaut-elle pour une lecture qui demande `wanted` ?
 * Sans marque, elle a été lue sans filtre (cache d'avant, invité, fixtures) et
 * contient tout. Une langue retirée ne périme rien : ce qui est tenu la
 * contient déjà.
 */
export function coversThreadLanguages(held: string | undefined, wanted: string | undefined): boolean {
  if (held === undefined) return true;
  if (wanted === undefined) return false;
  const known = new Set(held.split(','));
  return wanted.split(',').every((language) => known.has(language));
}

export type ThreadLanguagesSource = {
  /** Sans conversation : les langues du compte, celles de toute conversation où rien n'a été demandé. */
  readonly read: (conversationId?: string) => ThreadLanguages;
  readonly subscribe: (listener: () => void) => () => void;
};

const sessionSource: ThreadLanguagesSource = {
  read: currentThreadLanguages,
  subscribe: (listener) => {
    const stops = [sessionStore.subscribe(() => listener()), subscribeInterfaceLanguage(() => listener())];
    return () => stops.forEach((stop) => stop());
  },
};

type ThreadWindowKey = readonly ['conversations', string, 'messages', ...(readonly unknown[])];

/** Le présent d'un fil et ses fenêtres ancrées (`messagesQueryKey`, `anchoredMessagesQueryKey`) — écrit ici pour ne pas importer le port qui importe ce module. */
const isThreadWindow = (key: readonly unknown[]): key is ThreadWindowKey => key[0] === 'conversations' && typeof key[1] === 'string' && key[2] === 'messages';

type HeldWindow = { readonly pages: readonly { readonly languages?: string }[] };

const isHeldWindow = (data: unknown): data is HeldWindow => typeof data === 'object' && data !== null && Array.isArray((data as { readonly pages?: unknown }).pages);

/**
 * Relit les fenêtres tenues à qui manque une langue que le lecteur demande : celle qu'on regarde tout de suite, les autres à
 * leur prochaine ouverture (une fenêtre ancrée ou un aperçu ne se relisent pas d'eux-mêmes). Le fil reste peint pendant la
 * relecture. `only` : les fenêtres de cette conversation seulement. Rendue quand ce qui est à l'écran est relu.
 */
export async function rereadUncoveredWindows(queryClient: QueryClient, read: ThreadLanguagesSource['read'] = currentThreadLanguages, only?: string): Promise<void> {
  if (threadLanguagesKey(read(only)) === undefined) return;
  await queryClient.invalidateQueries({
    predicate: ({ queryKey, state }) => {
      if (!isThreadWindow(queryKey) || (only !== undefined && queryKey[1] !== only) || !isHeldWindow(state.data)) return false;
      const wanted = threadLanguagesKey(read(queryKey[1]));
      return !state.data.pages.every((page) => coversThreadLanguages(page.languages, wanted));
    },
  });
}

/** **CHANGER DE LANGUE RELIT** — dès que la liste du lecteur gagne une langue, toute fenêtre tenue qui ne la contient pas est périmée. */
export function watchThreadLanguages(queryClient: QueryClient, source: ThreadLanguagesSource = sessionSource): () => void {
  let known: string | undefined;
  const followAccount = (): void => {
    const account = threadLanguagesKey(source.read());
    if (account === known) return;
    known = account;
    void rereadUncoveredWindows(queryClient, source.read);
  };
  const stop = source.subscribe(followAccount);
  followAccount();
  return stop;
}
