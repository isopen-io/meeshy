import { useEffect, useState, type CSSProperties } from 'react';

import { feedbackIssuesFor, FEEDBACK_GOOD_RATING, type CallFeedbackIssue, type CallFeedbackPrompt, type CallFeedbackRating } from '@/lib/calls/call-feedback';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { layerMotion } from '@/lib/view/dialog-exit';
import { impact } from '@/lib/view/haptics';

import '@/styles/call-button-press.css';
import '@/styles/call-dial.css';
import '@/styles/kit-motion.css';

import { Arrives } from './call-arrives';
import { GlyphSvg } from './glyph';
import { CALL_FEEDBACK_GLYPHS } from './glyphs-call-feedback';

/**
 * **LA NOTE D'APRÈS-APPEL** (#8072) — une carte discrète en bas de l'écran,
 * après l'appel qui vient de finir (quand `feedbackPromptFor` l'a tiré) :
 * elle ne couvre rien, on continue d'utiliser l'app dessous. 4 ou 5 étoiles
 * partent d'un toucher ; en dessous, elle demande ce qui a gêné. Elle se
 * retire seule si personne n'y touche.
 */

export const FEEDBACK_IDLE_MS = 20_000;

const RATINGS: readonly CallFeedbackRating[] = [1, 2, 3, 4, 5];
const STAR = 'var(--ios-warning)';

export function CallFeedbackCard({
  prompt,
  language,
  onRate,
  onSkip,
  leaving = false,
}: {
  readonly prompt: CallFeedbackPrompt;
  readonly language: InterfaceLanguage;
  readonly onRate: (rating: CallFeedbackRating, issues: readonly CallFeedbackIssue[]) => void;
  readonly onSkip: () => void;
  readonly leaving?: boolean;
}) {
  const [rating, setRating] = useState<CallFeedbackRating | null>(null);
  const [issues, setIssues] = useState<readonly CallFeedbackIssue[]>([]);

  useEffect(() => {
    if (rating !== null) return undefined;
    const handle = setTimeout(onSkip, FEEDBACK_IDLE_MS);
    return () => clearTimeout(handle);
  }, [rating, onSkip]);

  const pick = (value: CallFeedbackRating) => {
    impact('light');
    if (value >= FEEDBACK_GOOD_RATING) {
      onRate(value, []);
      return;
    }
    setRating(value);
  };
  const toggle = (issue: CallFeedbackIssue) =>
    setIssues((current) => (current.includes(issue) ? current.filter((item) => item !== issue) : [...current, issue]));

  return (
    <div className="pointer-events-none fixed inset-x-0 z-[150] flex justify-center px-4" style={{ bottom: 'calc(env(safe-area-inset-bottom, 0px) + 88px + var(--send-tray-space, 0px))' }}>
      <section
        aria-labelledby="call-feedback-title"
        className="pointer-events-auto flex w-full max-w-sm flex-col gap-3 rounded-card p-4 shadow-lg"
        {...layerMotion(leaving, { '--layer-shift': '0 24px', '--layer-scale': '1', backgroundColor: 'var(--color-ios-card)', color: 'var(--color-ios-ink)', boxShadow: 'var(--shadow-lg)' } as CSSProperties)}
        data-call-feedback={prompt.callId}
      >
        <div className="flex items-start gap-2">
          <h2 id="call-feedback-title" className="min-w-0 flex-1 text-body font-semibold">
            {translate(language, 'callFeedback.title', { name: prompt.title })}
          </h2>
          <button
            type="button"
            aria-label={translate(language, 'callFeedback.skip')}
            onClick={onSkip}
            className="call-button-press -m-2 grid size-11 shrink-0 place-items-center rounded-full"
            style={{ color: 'var(--color-ios-ink-3)' }}
          >
            <GlyphSvg glyph={CALL_FEEDBACK_GLYPHS.x} size={18} />
          </button>
        </div>
        <div className="flex justify-center gap-1">
          {RATINGS.map((value) => {
            const lit = rating !== null && value <= rating;
            return (
              <button
                key={value}
                type="button"
                aria-label={translate(language, 'callFeedback.stars', { count: String(value) })}
                aria-pressed={rating === value}
                onClick={() => pick(value)}
                className="call-button-press grid size-11 place-items-center rounded-full"
                style={{ color: lit ? STAR : 'var(--color-ios-ink-3)' }}
                data-call-feedback-star={value}
              >
                {lit ? (
                  <span key={rating} className="kit-toggle-pop grid place-items-center">
                    <GlyphSvg glyph={CALL_FEEDBACK_GLYPHS.starFill} size={28} />
                  </span>
                ) : (
                  <GlyphSvg glyph={CALL_FEEDBACK_GLYPHS.star} size={28} />
                )}
              </button>
            );
          })}
        </div>
        {rating === null ? null : (
          <Arrives className="flex flex-col gap-3">
            <p className="text-check" style={{ color: 'var(--color-ios-ink-2)' }}>
              {translate(language, 'callFeedback.issuesTitle')}
            </p>
            <div className="flex flex-wrap gap-2">
              {feedbackIssuesFor(prompt.media).map((issue) => {
                const on = issues.includes(issue);
                return (
                  <button
                    key={issue}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(issue)}
                    className="call-press min-h-11 rounded-chip px-3 text-check"
                    style={{
                      backgroundColor: on ? 'var(--color-ios-brand)' : 'var(--color-ios-surface)',
                      color: on ? 'var(--color-ios-on-brand)' : 'var(--color-ios-ink)',
                    }}
                    data-call-feedback-issue={issue}
                  >
                    {translate(language, `callFeedback.issue.${issue}`)}
                  </button>
                );
              })}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => onRate(rating, issues)}
                className="call-press min-h-11 rounded-full px-5 text-body font-semibold"
                style={{ backgroundColor: 'var(--color-ios-brand)', color: 'var(--color-ios-on-brand)' }}
              >
                {translate(language, 'callFeedback.send')}
              </button>
            </div>
          </Arrives>
        )}
      </section>
    </div>
  );
}
