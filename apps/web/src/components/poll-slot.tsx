import { lazy, Suspense, useEffect, useState } from 'react';

import { messageContentKind, type MessageContentSubject } from '@meeshy/shared/utils/message-content-kind';

import { isPollCatalogLoaded, loadPollCatalog } from '@/lib/i18n-poll-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';

import type { ServedQuestion } from './poll-results-sheet';

/**
 * LA PLACE DU SONDAGE DANS UNE RANGÉE (#12639) — posée par la bulle
 * (`bubble.tsx`) et par la rangée focale (`focal-row.tsx`, modes focale et
 * script), sous le texte de la question. Elle ne coûte rien au fil : un
 * message qui n'est pas un sondage ne rend rien, et la bulle du sondage
 * (`poll-card.tsx`) arrive à la demande avec son catalogue — le chunk du fil
 * est à son plafond (`budgets.json` › `thread`). Un envoi encore local n'a
 * pas de sondage chez le serveur : rien à lire.
 */
const LazyPollCard = lazy(() => import('./poll-card').then((module) => ({ default: module.PollCard })));

export function PollSlot({
  message,
  question,
}: {
  readonly message: MessageContentSubject & { readonly conversationId: string };
  /** La question telle que la rangée la SERT (Prisme) : la feuille des résultats la pose, jamais l'original. */
  readonly question?: ServedQuestion;
}) {
  const language = currentInterfaceLanguage();
  const shape = messageContentKind(message);
  const isPoll = shape.kind === 'poll' && !shape.flags.optimistic;
  const ready = isPollCatalogLoaded(language);
  const [, setLoads] = useState(0);

  useEffect(() => {
    if (!isPoll || ready) return;
    void loadPollCatalog(language).then(
      () => setLoads((count) => count + 1),
      () => undefined,
    );
  }, [isPoll, ready, language]);

  if (!isPoll || !ready) return null;
  return (
    <Suspense fallback={null}>
      <LazyPollCard conversationId={message.conversationId} messageId={message.id} language={language} {...(question === undefined || question.text.length === 0 ? {} : { question })} />
    </Suspense>
  );
}
