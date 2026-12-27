import { describe, expect, it } from 'vitest';

import type { TranslationFailureCode, TranslationRequest, TranslationTarget } from '../../types/translation-request.js';
import type { TranslationEngine } from '../../utils/translation-display.js';
import {
  MAX_TRANSLATION_ENTRIES,
  announceTranslationRequest,
  beginTranslationRequest,
  expireTranslationRequests,
  isTranslationEndToAnnounce,
  isTranslationRequestToSend,
  receiveTranslationRequest,
  settleTranslationRequest,
  translationEntriesForContent,
  translationEntryKey,
  translationFailureOfServerCode,
  type TranslationEntries,
  type TranslationEntry,
  type TranslationPlace,
} from '../../utils/translation-request-ledger.js';
import { runVectors } from './harness.js';

type LedgerEvent =
  | { readonly kind: 'begin'; readonly target: TranslationTarget; readonly language: string; readonly place: TranslationPlace | null; readonly engine: TranslationEngine; readonly mayReachServer: boolean; readonly now: string }
  | { readonly kind: 'receive'; readonly request: TranslationRequest }
  | { readonly kind: 'settle'; readonly key: string; readonly failure: TranslationFailureCode | null; readonly now: string }
  | { readonly kind: 'refuse'; readonly key: string; readonly code: string | null; readonly now: string }
  | { readonly kind: 'announce'; readonly key: string }
  | { readonly kind: 'expire'; readonly now: string };

type LedgerVector = {
  readonly entries: readonly TranslationEntry[];
  readonly event: LedgerEvent | null;
  readonly content: { readonly id: string; readonly editedAt: string | null };
};

const keyOf = ({ request }: TranslationEntry): string => translationEntryKey(request.target, request.targetLanguage);
const ledgerOf = (entries: readonly TranslationEntry[]): TranslationEntries => Object.fromEntries(entries.map((entry) => [keyOf(entry), entry]));

const after = (entries: TranslationEntries, event: LedgerEvent | null): TranslationEntries => {
  switch (event?.kind) {
    case undefined:
      return entries;
    case 'begin':
      return beginTranslationRequest(entries, { ...event, now: Date.parse(event.now) });
    case 'receive':
      return receiveTranslationRequest(entries, event.request);
    case 'settle':
      return settleTranslationRequest(entries, event.key, event.failure, Date.parse(event.now));
    case 'refuse':
      return settleTranslationRequest(entries, event.key, translationFailureOfServerCode(event.code), Date.parse(event.now));
    case 'announce':
      return announceTranslationRequest(entries, event.key);
    case 'expire':
      return expireTranslationRequests(entries, Date.parse(event.now));
  }
};

runVectors('translation-request-ledger', ({ entries, event, content }: LedgerVector) => {
  const ledger = after(ledgerOf(entries), event);
  const keys = (kept: readonly TranslationEntry[]) => kept.map(keyOf).sort();
  const all = Object.values(ledger);
  return {
    entries: Object.keys(ledger).sort().map((key) => ledger[key]),
    toSend: keys(all.filter(isTranslationRequestToSend)),
    toAnnounce: keys(all.filter(isTranslationEndToAnnounce)),
    forContent: keys(translationEntriesForContent(ledger, content)),
  };
});

const beginPost = (entries: TranslationEntries, index: number): TranslationEntries =>
  beginTranslationRequest(entries, { target: { kind: 'post', id: `p${index}` }, language: 'fr', place: { kind: 'post', postId: `p${index}` }, engine: 'meeshy', mayReachServer: true, now: index });

describe('le registre reste borné', () => {
  it('aux demandes les plus récentes', () => {
    const full = Array.from({ length: MAX_TRANSLATION_ENTRIES + 1 }, (_, index) => index).reduce(beginPost, {});
    expect(Object.keys(full)).toHaveLength(MAX_TRANSLATION_ENTRIES);
    expect(full['post|p0||fr']).toBeUndefined();
  });

  it('rend le même registre quand un événement ne change rien', () => {
    const entries = beginPost({}, 1);
    expect(expireTranslationRequests(entries, 2)).toBe(entries);
    expect(announceTranslationRequest(entries, 'inconnue')).toBe(entries);
    expect(settleTranslationRequest(entries, 'inconnue', null, 2)).toBe(entries);
  });
});
