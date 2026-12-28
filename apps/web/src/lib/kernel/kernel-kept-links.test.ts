import { describe, expect, test } from 'bun:test';

import { MEESHY_WEB_HOSTS } from '@meeshy/shared/utils/content-link';
import { parseBlocks, type TextBlock } from '@meeshy/shared/utils/text-blocks';
import { segmentText, type TextSegment } from '@meeshy/shared/utils/text-segments';

import vectors from '../../../../../packages/shared/fixtures/kernel-kept-links.vectors.json';
import { linkRestorer, tracksLinks } from './kernel-kept-links';

const { links, restored, unknown, untracked } = vectors.tracked;
const restore = linkRestorer({ trackingLinks: links });

/** Ce que l'app ouvrirait dans un texte, et qui passerait par un lien suivi. */
const trackedOf = (segments: readonly TextSegment[]): readonly string[] =>
  segments.flatMap((segment): readonly string[] => {
    if (segment.kind === 'emphasis') return trackedOf(segment.children);
    if (segment.kind === 'tracked-link') return [segment.text];
    if (segment.kind !== 'url' || segment.href.startsWith('mailto:')) return [];
    const { hostname, pathname } = new URL(segment.href);
    return MEESHY_WEB_HOSTS.has(hostname.replace(/\.$/, '')) && /^\/l\/./i.test(pathname) ? [segment.href] : [];
  });
const wordsOf = (block: TextBlock): readonly string[] => {
  if (block.kind === 'code') return [];
  return block.kind === 'list' ? block.items : [block.text];
};
const opensTracked = (text: string): readonly string[] =>
  parseBlocks(text).flatMap(wordsOf).flatMap((words) => trackedOf(segmentText(words, { hashtags: false, mentions: [] })));

describe('un lien suivi redevient l’adresse d’origine, comme sur l’iPhone et Android (#26613)', () => {
  for (const { label, text, expected } of restored) test(label, () => expect(restore(text)).toBe(expected));

  test('toute écriture que l’app rend ouvrable est reconnue', () => {
    const opened = restored.filter(({ text }) => opensTracked(text).length > 0);
    expect(opened.length).toBeGreaterThanOrEqual(15);
    for (const { label, text, expected } of opened.filter(({ text, expected }) => text !== expected)) {
      expect({ label, left: opensTracked(expected) }).toEqual({ label, left: [] });
      expect({ label, tracked: tracksLinks(text) }).toEqual({ label, tracked: true });
    }
  });

  test('un lien que la carte ne connaît pas reste écrit, et se dit suivi', () => {
    for (const { label, text } of unknown) {
      expect({ label, kept: restore(text), tracked: tracksLinks(text) }).toEqual({ label, kept: text, tracked: true });
      expect({ label, opens: opensTracked(text).length }).toEqual({ label, opens: 1 });
    }
  });

  test('une adresse qui n’est pas suivie s’ouvre', () => {
    for (const { label, text } of untracked) expect({ label, tracked: tracksLinks(text) }).toEqual({ label, tracked: false });
  });
});
