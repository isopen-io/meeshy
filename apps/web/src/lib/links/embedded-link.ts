import type { ContentTrackingLink } from '@meeshy/shared/types/post';
import { contentLinkTarget, type ContentLinkTarget } from '@meeshy/shared/utils/content-link';
import { segmentText, type TextSegment } from '@meeshy/shared/utils/text-segments';

import type { ContentLinkCandidates } from './content-link';

/**
 * **LA CARTE REMPLACE SON LIEN** (#21307, parapluie #21305, directive porteur
 * du 2026-12-02) — quand un message, une publication ou une story montre la
 * carte d'un contenu Meeshy, l'adresse que la carte représente quitte le texte
 * LU. Le texte STOCKÉ n'est jamais réécrit : un ancien client garde le lien,
 * et le nouveau le retrouve dès que la carte ne peut pas s'afficher.
 *
 * Deux lois, pures :
 *
 * - `electEmbeddedLink` : QUEL candidat la carte représente, élu exactement
 *   comme `ContentLinkSlot` l'élit (un lien suivi qui ne désigne rien passe la
 *   main, une panne rend l'adresse au texte) ;
 * - `withoutEmbeddedLink` : le texte servi sans cette adresse, ni le préfixe
 *   « 🔗 Réel de X : » que les feuilles de partage posent devant elle.
 */

/** L'état de la carte pour un candidat : celui du contenu (`contentPostStateOf`) ou du lien suivi (`contentTargetStateOf`). */
export type EmbeddedCandidateState = { readonly kind: 'loading' | 'card' | 'unavailable' | 'failed' | 'content' | 'none' };

export function electEmbeddedLink(candidates: ContentLinkCandidates, states: readonly (EmbeddedCandidateState | undefined)[]): ContentLinkTarget | null {
  for (const [index, candidate] of candidates.entries()) {
    const state = states[index]?.kind ?? 'loading';
    if (state === 'failed') return null;
    if (candidate.kind === 'tracked' && state === 'none') continue;
    return candidate;
  }
  return null;
}

const keyOf = (target: ContentLinkTarget): string => (target.kind === 'content' ? `content:${target.postId}` : `tracked:${target.token}`);

/** Ce qu'on LIT d'un lien, quand c'est son adresse même (jamais le libellé d'un lien markdown), et ce qu'il désigne. */
const writtenLinksOf = (segments: readonly TextSegment[]): readonly { readonly text: string; readonly href: string }[] =>
  segments.flatMap((segment): readonly { readonly text: string; readonly href: string }[] => {
    if (segment.kind === 'emphasis') return writtenLinksOf(segment.children);
    if (segment.kind === 'url' && segment.text.includes('://')) return [{ text: segment.text, href: segment.href }];
    if (segment.kind === 'tracked-link' && segment.url !== null) return [{ text: segment.text, href: segment.url }];
    return [];
  });

const escaped = (literal: string): string => literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Le préfixe des partages (« 🔗 Reel by X: », traduit ou non) part avec l'adresse qu'il annonce, et l'espace qui la suit aussi. */
const removalOf = (written: string): RegExp => new RegExp(`(?:\u{1F517}️?[^\\n]*?:[^\\S\\n]*)?${escaped(written)}[^\\S\\n]*`, 'gu');

export function withoutEmbeddedLink(
  text: string,
  params: { readonly target: ContentLinkTarget; readonly trackingLinks?: readonly ContentTrackingLink[] | undefined },
): string {
  const wanted = keyOf(params.target);
  const written = writtenLinksOf(
    segmentText(text, { hashtags: false, mentions: [], ...(params.trackingLinks === undefined ? {} : { trackingLinks: params.trackingLinks }) }),
  ).filter((link) => {
    const target = contentLinkTarget(link.href);
    return target !== null && keyOf(target) === wanted;
  });
  if (written.length === 0) return text;
  const stripped = [...new Set(written.map((link) => link.text))].reduce((current, literal) => current.replace(removalOf(literal), ''), text);
  return stripped
    .replace(/[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
