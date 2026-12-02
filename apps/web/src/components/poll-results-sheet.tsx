import { useEffect, useRef } from 'react';

import type { PollViewerResults } from '@meeshy/shared/types/poll';

import { translatePoll } from '@/lib/i18n-poll-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { pollIsOpen, pollPercent, pollShare } from '@/lib/polls/poll-view';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/** Le texte de la question tel que la rangée le sert (`served()`), et sa langue. */
export type ServedQuestion = { readonly text: string; readonly language?: string };

/**
 * LES RÉSULTATS D'UN SONDAGE (#12639) — la feuille que « Voir les résultats »
 * ouvre, depuis le menu d'appui long ou la bulle. Elle lit le MÊME cache que
 * la bulle (`pollQueryKey`), que `poll:voted` / `poll:closed` réécrivent :
 * les décomptes bougent sous les yeux, « En direct » tant que le sondage est
 * ouvert. Échap et le retour ferment ; le focus revient à qui l'a ouverte.
 */
export function PollResultsSheet({
  results,
  question,
  language,
  onClose,
}: {
  readonly results: PollViewerResults;
  /** La question SERVIE par le Prisme, celle que la bulle montre ; à défaut, celle du sondage. */
  readonly question?: ServedQuestion;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
}) {
  useBackDismiss(onClose, { escape: true });
  const panel = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('[data-poll-results-close]')?.focus();
    return () => opener?.focus?.();
  }, []);

  const open = pollIsOpen(results, new Date());
  const titleId = `poll-results-title-${results.pollId}`;

  return (
    <div className="fixed inset-0 z-[220] flex items-end justify-center sm:items-center">
      <button type="button" aria-label={translatePoll(language, 'poll.results.close')} tabIndex={-1} onClick={onClose} className="absolute inset-0 active:opacity-80" style={{ background: 'var(--color-scrim)' }} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-poll-results=""
        className="relative flex max-h-[85vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-t-card p-4 pb-safe sm:rounded-card"
        style={{ background: 'var(--ios-surface)', color: 'var(--color-ios-ink)' }}
      >
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-body font-semibold">
            {translatePoll(language, 'poll.results.title')}
          </h2>
          <span className="text-caption font-semibold" style={{ color: open ? 'var(--accent)' : 'var(--color-ios-ink-2)' }}>
            {translatePoll(language, open ? 'poll.results.live' : 'poll.card.closed')}
          </span>
        </div>
        <p className="text-body" dir="auto" data-poll-results-question="" {...(question?.language === undefined ? {} : { lang: question.language })}>
          {question?.text ?? results.question}
        </p>
        <ul className="flex flex-col gap-2.5" aria-live="polite">
          {results.options.map((option) => {
            const share = pollShare(option.votes, results.totalVoters);
            const mine = results.myOptionIds.includes(option.id);
            return (
              <li key={option.id} data-poll-result={option.id} className="flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-3 text-body">
                  <span dir="auto" className={mine ? 'font-semibold' : undefined}>
                    {option.text}
                    {mine ? <span className="ms-2 text-caption" style={{ color: 'var(--accent)' }}>{translatePoll(language, 'poll.option.mine')}</span> : null}
                  </span>
                  <span className="shrink-0 tabular-nums">{`${pollPercent(share, language)} · ${option.votes}`}</span>
                </div>
                <span aria-hidden className="block h-1.5 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--accent) 14%, transparent)' }}>
                  <span className="block h-full rounded-full" style={{ width: `${share}%`, background: 'var(--accent)' }} />
                </span>
              </li>
            );
          })}
        </ul>
        <p className="text-caption">
          {results.totalVoters === 0
            ? translatePoll(language, 'poll.results.empty')
            : translatePoll(language, 'poll.card.voters', { count: String(results.totalVoters) })}
        </p>
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="min-h-11 rounded-full px-4 text-body font-semibold active:opacity-80" style={{ color: 'var(--accent)' }} data-poll-results-close="">
            {translatePoll(language, 'poll.results.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
