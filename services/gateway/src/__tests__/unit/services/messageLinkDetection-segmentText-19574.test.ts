import { describe, it, expect } from '@jest/globals';
import { messageHasLink } from '../../../services/conversations/messageLinkDetection';
import { segmentText } from '@meeshy/shared/utils/text-segments';

const flatKinds = (content: string): string[] => {
  const walk = (segs: readonly any[]): string[] => segs.flatMap((s) => (s.kind === 'emphasis' ? walk(s.children) : [s.kind]));
  return walk(segmentText(content));
};

describe('#19574 — le compteur « Liens » et le lien que la bulle DESSINE', () => {
  it.each([
    ['www sans schéma', 'rdv sur www.meeshy.me/join'],
    ['lien markdown', '[site](https://exemple.org)'],
  ])('%s : la bulle dessine un lien ⇒ le compteur le compte', (_l, content) => {
    const drawsLink = flatKinds(content).some((k) => k === 'url' || k === 'tracked-link');
    expect(drawsLink).toBe(true);
    expect(messageHasLink(content)).toBe(drawsLink);
  });
});
