import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { POLL_LIMITS } from '@meeshy/shared/types/poll-limits';

import { newClientMessageId } from '@/lib/api/client-message-id';
import { apiDeps } from '@/lib/api/deps';
import type { ApiResult, HttpRequest } from '@/lib/api/http';
import { createPoll } from '@/lib/api/polls';
import { translatePoll } from '@/lib/i18n-poll-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { pollDraftVerdict } from '@/lib/polls/poll-view';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * COMPOSER UN SONDAGE (#12639) — la feuille qu'ouvre la tuile « Sondage » du
 * tiroir : une question, de deux à dix options, « Plusieurs réponses » et
 * « Vote anonyme ». « Envoyer » ne s'offre que pour ce que la passerelle
 * acceptera (`pollDraftVerdict`, ses bornes) ; un doublon se dit sous les
 * options. L'identifiant d'envoi est tiré UNE fois : un second essai après une
 * coupure ne crée pas deux sondages. Un refus garde le brouillon et se dit.
 */

type Transport = { readonly request: <T>(request: HttpRequest) => Promise<ApiResult<T>> };

const FAILURE = { refused: 'poll.compose.refused', offline: 'poll.compose.offline' } as const;

const ROW = 'color-mix(in srgb, var(--accent) 8%, var(--ios-surface))';

export function PollComposeSheet({
  conversationId,
  language,
  onClose,
  onSent,
  transport = apiDeps.transport,
}: {
  readonly conversationId: string;
  readonly language: InterfaceLanguage;
  readonly onClose: () => void;
  readonly onSent?: (() => void) | undefined;
  readonly transport?: Transport;
}) {
  const queryClient = useQueryClient();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<readonly string[]>(['', '']);
  const [multipleChoice, setMultipleChoice] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<keyof typeof FAILURE | null>(null);
  const [clientMessageId] = useState(newClientMessageId);
  const panel = useRef<HTMLFormElement | null>(null);
  useBackDismiss(onClose, { escape: true });

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('[data-poll-compose-question]')?.focus();
    return () => opener?.focus?.();
  }, []);

  const verdict = pollDraftVerdict({ question, options });
  const setOption = (index: number, value: string) => setOptions((current) => current.map((option, at) => (at === index ? value : option)));

  const submit = () => {
    if (!verdict.ready || sending) return;
    setSending(true);
    setFailure(null);
    const request = { question: verdict.question, options: verdict.options, multipleChoice, anonymous, clientMessageId };
    void createPoll({ queryClient, transport, conversationId, request }).then((outcome) => {
      setSending(false);
      if (outcome !== 'sent') return setFailure(outcome);
      onSent?.();
      onClose();
    });
  };

  return (
    <div className="fixed inset-0 z-[220] flex items-end justify-center sm:items-center">
      <button type="button" aria-label={translatePoll(language, 'poll.compose.cancel')} tabIndex={-1} onClick={onClose} className="absolute inset-0 active:opacity-80" style={{ background: 'var(--color-scrim)' }} />
      <form
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="poll-compose-title"
        data-poll-compose=""
        className="relative flex max-h-[85vh] w-full max-w-md flex-col gap-3 overflow-y-auto rounded-t-card p-4 pb-safe sm:rounded-card"
        style={{ background: 'var(--ios-surface)', color: 'var(--color-ios-ink)' }}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <h2 id="poll-compose-title" className="text-body font-semibold">
          {translatePoll(language, 'poll.compose.title')}
        </h2>
        <label className="flex flex-col gap-1 text-caption" htmlFor="poll-compose-question">
          {translatePoll(language, 'poll.compose.question')}
          <input
            id="poll-compose-question"
            data-poll-compose-question=""
            type="text"
            dir="auto"
            value={question}
            maxLength={POLL_LIMITS.questionMaxLength}
            placeholder={translatePoll(language, 'poll.compose.questionPlaceholder')}
            onInput={(event) => setQuestion(event.currentTarget.value)}
            className="min-h-11 w-full rounded-card px-3 text-body"
            style={{ background: ROW, color: 'var(--color-ios-ink)' }}
          />
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-caption">{translatePoll(language, 'poll.compose.options')}</legend>
          {options.map((option, index) => {
            const label = translatePoll(language, 'poll.compose.option', { n: String(index + 1) });
            return (
              <div key={index} className="flex items-center gap-2">
                <input
                  data-poll-compose-option={index}
                  type="text"
                  dir="auto"
                  aria-label={label}
                  placeholder={label}
                  value={option}
                  maxLength={POLL_LIMITS.optionMaxLength}
                  onInput={(event) => setOption(index, event.currentTarget.value)}
                  className="min-h-11 w-full rounded-card px-3 text-body"
                  style={{ background: ROW, color: 'var(--color-ios-ink)' }}
                />
                {options.length > POLL_LIMITS.minOptions ? (
                  <button
                    type="button"
                    data-poll-compose-remove={index}
                    aria-label={translatePoll(language, 'poll.compose.removeOption', { n: String(index + 1) })}
                    onClick={() => setOptions((current) => current.filter((_, at) => at !== index))}
                    className="grid min-h-11 min-w-11 place-items-center rounded-full text-body active:opacity-80"
                  >
                    <span aria-hidden>×</span>
                  </button>
                ) : null}
              </div>
            );
          })}
          {options.length < POLL_LIMITS.maxOptions ? (
            <button
              type="button"
              data-poll-compose-add=""
              onClick={() => setOptions((current) => [...current, ''])}
              className="min-h-11 self-start rounded-full px-3 text-body font-semibold active:opacity-80"
              style={{ color: 'var(--accent)' }}
            >
              {translatePoll(language, 'poll.compose.addOption')}
            </button>
          ) : null}
          {verdict.duplicate ? (
            <p className="text-caption" style={{ color: 'var(--ios-error-strong)' }}>
              {translatePoll(language, 'poll.compose.duplicate')}
            </p>
          ) : null}
        </fieldset>
        <label className="flex min-h-11 items-center justify-between gap-3 text-body">
          {translatePoll(language, 'poll.compose.multiple')}
          <input data-poll-compose-multiple="" type="checkbox" checked={multipleChoice} onChange={(event) => setMultipleChoice(event.currentTarget.checked)} className="size-5" />
        </label>
        <label className="flex min-h-11 items-center justify-between gap-3 text-body">
          {translatePoll(language, 'poll.compose.anonymous')}
          <input data-poll-compose-anonymous="" type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.currentTarget.checked)} className="size-5" />
        </label>
        {failure === null ? null : (
          <p role="alert" className="text-caption" style={{ color: 'var(--ios-error-strong)' }}>
            {translatePoll(language, FAILURE[failure])}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" data-poll-compose-cancel="" onClick={onClose} className="min-h-11 rounded-full px-4 text-body active:opacity-80">
            {translatePoll(language, 'poll.compose.cancel')}
          </button>
          <button
            type="submit"
            data-poll-compose-send=""
            disabled={!verdict.ready || sending}
            className="min-h-11 rounded-full px-4 text-body font-semibold disabled:opacity-40 active:opacity-80"
            style={{ background: 'var(--accent)', color: 'var(--color-ios-on-brand)' }}
          >
            {translatePoll(language, sending ? 'poll.compose.sending' : 'poll.compose.send')}
          </button>
        </div>
      </form>
    </div>
  );
}
