import { useEffect, useState } from 'react';

import type { Conversation } from '@/lib/api/types';
import type { PeekingTexts } from '@/lib/interface-catalogs/peeking-texts';
import type { InterfaceLanguage } from '@/lib/interface-language';

import { isGroup, titleOf } from './conversation';
import { usePeekersIn } from './use-conversation-peeking';
import { hereKeyOf } from './use-conversation-viewing';

type Texts = Readonly<Record<InterfaceLanguage, PeekingTexts>>;
export type NameOf = (userId: string) => string | undefined;

let texts: Texts | null = null;

export async function loadPeekingTexts(): Promise<void> {
  if (texts === null) texts = (await import('@/lib/interface-catalogs/peeking-texts')).PEEKING_TEXTS;
}

/** Un ou deux épieurs connus se nomment ; au-delà, ou inconnus, ils se comptent. */
export function peekSentence(own: PeekingTexts, language: InterfaceLanguage, names: readonly (string | undefined)[], beyondTwo: 'many' | 'manyShort' = 'many'): string {
  const [first, second] = names;
  if (names.length === 1) return first === undefined ? own.someone : own.one.replace('{first}', () => first);
  if (names.length === 2 && first !== undefined && second !== undefined) {
    return own.two.replace('{first}', () => first).replace('{second}', () => second);
  }
  return own[beyondTwo].replace('{count}', new Intl.NumberFormat(language).format(names.length));
}

/** Le nom d'un épieur d'une conversation listée : le titre d'un direct EST l'autre ; dans un groupe, un participant servi. */
export const peekerNameIn =
  (conversation: Conversation, viewerId: string): NameOf =>
  (userId) => {
    if (!isGroup(conversation)) return titleOf(conversation, viewerId);
    const participant = conversation.participants?.find((candidate) => hereKeyOf(candidate) === userId);
    const name = participant?.nickname ?? participant?.displayName ?? participant?.user?.displayName;
    return name === null || name === '' ? undefined : name;
  };

/** « Nour épie la conversation » — `undefined` quand personne n'épie. */
export function usePeekSpoken(conversationId: string | undefined, language: InterfaceLanguage, nameOf?: NameOf, beyondTwo: 'many' | 'manyShort' = 'many'): string | undefined {
  const peekers = usePeekersIn(conversationId);
  const peeked = peekers.length > 0;
  const [, setReady] = useState(texts !== null);
  useEffect(() => {
    if (!peeked || texts !== null) return undefined;
    let live = true;
    loadPeekingTexts().then(
      () => {
        if (live) setReady(true);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [peeked]);
  return !peeked || texts === null ? undefined : peekSentence(texts[language], language, peekers.map((userId) => nameOf?.(userId)), beyondTwo);
}
