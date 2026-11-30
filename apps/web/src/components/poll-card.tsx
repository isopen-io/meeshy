import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useStore } from 'zustand/react';

import type { PollViewerResults } from '@meeshy/shared/types/poll';

import { apiDeps } from '@/lib/api/deps';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { performPollVote, pollQueryOptions, type PollVoteOutcome } from '@/lib/api/polls';
import { watchRealtime, type WatchRealtime } from '@/lib/api/watch-realtime';
import { translatePoll } from '@/lib/i18n-poll-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { bindPollLive } from '@/lib/polls/poll-live';
import { openPollResults, pollResultsStore } from '@/lib/polls/poll-results-store';
import { pollIsOpen, pollPercent, pollShare, toggleChoice } from '@/lib/polls/poll-view';

import { PollResultsSheet, type ServedQuestion } from './poll-results-sheet';

/**
 * LA BULLE D'UN SONDAGE (#12639) — sous la question (le texte du message, que
 * le Prisme sert déjà), les options avec leur part, le nombre de votants et
 * « Voir les résultats ». Montée par `PollSlot` dans les trois modes de
 * lecture (bulles, focale, script), chargée à la demande avec son catalogue.
 *
 * - CACHE D'ABORD : le sondage en cache se montre sans attendre ; seul un
 *   cache vide dit « Chargement du sondage… ».
 * - VOTE OPTIMISTE : le toucher choisit tout de suite (`aria-pressed`), la
 *   réponse du serveur fait foi, un refus rend le choix d'avant et se dit
 *   (`performPollVote`). Retoucher son choix unique retire le vote.
 * - EN DIRECT : `poll:voted` / `poll:closed` réécrivent le cache
 *   (`bindPollLive`), la bulle et la feuille des résultats suivent.
 * - CLOS : les options ne sont plus des boutons — rien n'est offert qui
 *   n'aurait pas d'effet.
 */

type Transport = { readonly request: <T>(request: HttpRequest) => Promise<ApiResult<T>> };

const VOTE_NOTICE = {
  done: null,
  closed: 'poll.vote.closed',
  offline: 'poll.vote.offline',
  failed: 'poll.vote.failed',
} as const satisfies Readonly<Record<PollVoteOutcome, string | null>>;

function OptionRow({
  option,
  totalVoters,
  mine,
  language,
}: {
  readonly option: PollViewerResults['options'][number];
  readonly totalVoters: number;
  readonly mine: boolean;
  readonly language: InterfaceLanguage;
}) {
  const share = pollShare(option.votes, totalVoters);
  return (
    <>
      <span aria-hidden className="absolute inset-y-0 start-0 rounded-card" style={{ width: `${share}%`, background: 'color-mix(in srgb, currentColor 16%, transparent)' }} />
      <span aria-hidden className="relative flex items-center justify-between gap-3">
        <span dir="auto" className={mine ? 'font-semibold' : undefined}>
          {mine ? '✓ ' : ''}
          {option.text}
        </span>
        <span className="shrink-0 tabular-nums">{pollPercent(share, language)}</span>
      </span>
    </>
  );
}

export function PollCard({
  conversationId,
  messageId,
  question,
  language,
  transport = apiDeps.transport,
  watch = watchRealtime,
}: {
  readonly conversationId: string;
  readonly messageId: string;
  readonly question?: ServedQuestion;
  readonly language: InterfaceLanguage;
  readonly transport?: Transport;
  readonly watch?: WatchRealtime;
}) {
  const queryClient = useQueryClient();
  const query = useQuery(pollQueryOptions({ transport, conversationId, messageId }));
  const [notice, setNotice] = useState<string | null>(null);
  const sheetOpen = useStore(pollResultsStore, (state) => state.target?.conversationId === conversationId && state.target.messageId === messageId);
  const closeSheet = useCallback(() => pollResultsStore.getState().close(), []);

  useEffect(() => watch((socket) => bindPollLive({ socket, queryClient })), [watch, queryClient]);

  const poll = query.data ?? null;
  if (poll === null) {
    return (
      <p data-poll-card="" className="mt-1 text-caption opacity-70">
        {translatePoll(language, query.isError || query.data === null ? 'poll.card.unavailable' : 'poll.card.loading')}
      </p>
    );
  }

  const open = pollIsOpen(poll, new Date());
  const vote = (optionId: string) => {
    setNotice(null);
    const optionIds = toggleChoice(poll.myOptionIds, optionId, poll.multipleChoice);
    void performPollVote({ queryClient, transport, conversationId, messageId, optionIds }).then((outcome) => {
      const key = VOTE_NOTICE[outcome];
      setNotice(key === null ? null : translatePoll(language, key));
    });
  };
  const label = (option: PollViewerResults['options'][number]) => {
    const summary = translatePoll(language, 'poll.option.summary', {
      option: option.text,
      percent: String(pollShare(option.votes, poll.totalVoters)),
      count: String(option.votes),
    });
    return poll.myOptionIds.includes(option.id) ? `${summary}, ${translatePoll(language, 'poll.option.mine')}` : summary;
  };
  const mode = [translatePoll(language, poll.multipleChoice ? 'poll.card.multiple' : 'poll.card.single'), ...(poll.anonymous ? [translatePoll(language, 'poll.card.anonymous')] : [])].join(' · ');

  return (
    <div data-poll-card="" className="mt-2 flex min-w-48 flex-col gap-1.5">
      <p className="text-caption opacity-80">{open ? mode : translatePoll(language, 'poll.card.closed')}</p>
      <ul className="flex flex-col gap-1.5">
        {poll.options.map((option) => {
          const mine = poll.myOptionIds.includes(option.id);
          const row = <OptionRow option={option} totalVoters={poll.totalVoters} mine={mine} language={language} />;
          const frame = 'relative block min-h-11 w-full overflow-hidden rounded-card px-3 py-2 text-start text-body';
          const ring = { border: `1px solid color-mix(in srgb, currentColor ${mine ? 55 : 22}%, transparent)` };
          return (
            <li key={option.id}>
              {open ? (
                <button type="button" data-poll-option={option.id} aria-pressed={mine} aria-label={label(option)} onClick={() => vote(option.id)} className={`${frame} active:opacity-80`} style={ring}>
                  {row}
                </button>
              ) : (
                <div data-poll-option={option.id} role="img" aria-label={label(option)} className={frame} style={ring}>
                  {row}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between gap-3 text-caption">
        <span className="opacity-80">{translatePoll(language, 'poll.card.voters', { count: String(poll.totalVoters) })}</span>
        <button type="button" data-poll-view-results="" onClick={() => openPollResults({ conversationId, messageId })} className="min-h-11 font-semibold underline-offset-2 hover:underline active:opacity-80">
          {translatePoll(language, 'poll.card.viewResults')}
        </button>
      </div>
      <p role="status" className="text-caption empty:hidden">
        {notice ?? ''}
      </p>
      {sheetOpen ? <PollResultsSheet results={poll} {...(question === undefined ? {} : { question })} language={language} onClose={closeSheet} /> : null}
    </div>
  );
}
