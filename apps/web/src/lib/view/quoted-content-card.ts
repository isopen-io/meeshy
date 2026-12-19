import type { Message } from '@/lib/api/types';
import { contentLinksIn, type ContentLinkCandidates } from '@/lib/links/content-link';

import type { QuotedPreview } from './quoted-preview';
import { linkRenderingOf } from './sender-links';

const NONE: ContentLinkCandidates = [];

/**
 * **RÉPONDRE À UN MESSAGE-CARTE MONTRE LA CARTE, LA RÉPONSE DESSOUS** — comme
 * une image ou une vidéo citée. Miroir de `QuotedReplyPresentation.contentCard(for:)`
 * (`apps/ios/Meeshy/Features/Main/Views/Bubble/QuotedReplyPresentation+ContentCard.swift`).
 *
 * Les liens de contenu Meeshy (post, réel, story, humeur, lien suivi `/l/`) du
 * texte ORIGINAL du message cité, que la citation pose en carte sous l'auteur ;
 * `EmbeddedLinkText` retire ensuite l'adresse du texte cité, comme la bulle
 * d'origine. Aucun candidat pour une citation protégée (son texte est un
 * placeholder), pour un média cité (il garde sa face) ni pour un expéditeur
 * sans compte (ses adresses restent du texte, #10286).
 */
export function quotedContentCandidatesOf(
  quote: Pick<Message, 'content' | 'sender' | 'anonymousSender' | 'trackingLinks'>,
  preview: Pick<QuotedPreview, 'isProtected' | 'media'>,
): ContentLinkCandidates {
  if (preview.isProtected || preview.media !== null || linkRenderingOf(quote) === 'plain') return NONE;
  return contentLinksIn(quote.content, { trackingLinks: quote.trackingLinks });
}
