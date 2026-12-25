import { Glyph } from '@/components/glyph';
import { useState, type CSSProperties, type FormEvent } from 'react';

import type { AppearanceDesign } from '@meeshy/shared/types/appearance-design';
import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';

import { attachmentSrc } from '@/lib/api/media-url';
import { moodComposeText } from '@/lib/i18n-mood-compose-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { MoodPageView } from '@/lib/mood/page-view';
import type { MoodReplyOutcome } from '@/lib/mood/reply';
import type { RainScheduler } from '@/lib/mood/rain-dom';
import type { ComposeLanguage } from '@/lib/view/use-compose-language';
import { useComposeLanguageQuestion } from '@/lib/view/use-compose-language-question';
import { layerMotion } from '@/lib/view/layer-presence';
import { initialsOf } from '@/lib/view/conversation';
import { href } from '@/routes/route-table';

import { ComposeLanguageControl } from './compose-language-control';
import { PeerAvatar } from './peer-avatar';
import { GlyphSvg } from './glyph';
import { DISCOVER_GLYPHS } from './glyphs-discover';
import { MoodRain } from './mood-rain';
import { PopOn } from './toggle-pop';
import { bannerPaint, ProfileBannerDesign, useScheme } from './profile-banner-design';

/**
 * **L'HUMEUR D'UN CONTACT, EN GRAND** (#10813) — le CORPS de la page, sans
 * lecture réseau : ce que la notification « nouvelle humeur » ouvre.
 *
 * Quatre plans, du fond vers le doigt : la BANNIÈRE de l'auteur en plein écran
 * (sa photo de bannière, sinon sa bannière de design, sinon un dégradé de son accent — #10933),
 * voilée pour que le texte reste lisible ; la PLUIE de son emoji ; au centre son
 * AVATAR et son MOT décoré, l'emoji en tête ; en bas, le champ qui RÉPOND en
 * privé (`performMoodReply`). Ma propre humeur n'a pas de champ : on ne se
 * répond pas.
 */
export type MoodPageBanner = {
  readonly image: string | null;
  readonly design: AppearanceDesign | null;
  readonly ring: AvatarRingDesign | null;
};

export type MoodReplyState = { readonly status: 'idle' | 'sending' } | MoodReplyOutcome;

const AVATAR_SIZE = 112;

function Backdrop({ banner, accent }: { readonly banner: MoodPageBanner; readonly accent: string }) {
  const scheme = useScheme();
  const paint = bannerPaint(banner);
  const painted =
    paint.kind === 'design' ? (
      <ProfileBannerDesign design={paint.design} accent={accent} scheme={scheme} />
    ) : paint.kind === 'photo' ? (
      <img src={attachmentSrc(paint.image)} alt="" className="block size-full object-cover" />
    ) : (
      <span
        data-mood-backdrop-fill
        className="block size-full"
        style={{ background: `linear-gradient(160deg, color-mix(in srgb, ${accent} 70%, var(--color-media-backdrop)), color-mix(in srgb, ${accent} 25%, var(--color-media-backdrop)))` }}
      />
    );
  return (
    <div data-mood-backdrop aria-hidden="true" className="absolute inset-0">
      {painted}
      <span className="absolute inset-0" style={{ background: 'linear-gradient(180deg, var(--color-scrim-soft), color-mix(in srgb, var(--color-media-backdrop) 15%, transparent) 40%, var(--color-scrim))' }} />
    </div>
  );
}

const REPLY_LINE_MOTION = { '--layer-shift': '0 4px', '--layer-scale': '1' } as CSSProperties;

function ReplyStatus({ state, language }: { readonly state: MoodReplyState; readonly language: InterfaceLanguage }) {
  if (state.status === 'sent') {
    return (
      <p data-mood-reply-status="sent" className="text-center text-caption text-on-media" {...layerMotion(false, REPLY_LINE_MOTION)}>
        {moodComposeText(language, 'mood.page.reply.sent')} ·{' '}
        <a href={href('thread', { conversation: state.conversationId })} className="font-semibold underline">
          {moodComposeText(language, 'mood.page.reply.open')}
        </a>
      </p>
    );
  }
  if (state.status === 'failed' || state.status === 'offline') {
    return (
      <p
        data-mood-reply-status={state.status}
        {...(state.status === 'failed' ? { role: 'alert' } : {})}
        className="text-center text-caption text-on-media"
        {...layerMotion(false, REPLY_LINE_MOTION)}
      >
        {moodComposeText(language, state.status === 'failed' ? 'mood.page.reply.failed' : 'mood.page.reply.offline')}
      </p>
    );
  }
  return null;
}

function ReplyField({
  language,
  onSend,
  compose,
}: {
  readonly language: InterfaceLanguage;
  readonly onSend: (text: string, language: string) => Promise<MoodReplyOutcome>;
  readonly compose: ComposeLanguage;
}) {
  const [text, setText] = useState('');
  const [state, setState] = useState<MoodReplyState>({ status: 'idle' });
  const [sentCount, setSentCount] = useState(0);
  const placeholder = moodComposeText(language, 'mood.page.reply.placeholder');
  const { ask, question } = useComposeLanguageQuestion(compose, 'message');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === '' || state.status === 'sending') return;
    const sent = text;
    ask(sent, (spoken) => {
      setState({ status: 'sending' });
      setSentCount((count) => count + 1);
      setText('');
      void onSend(sent, spoken).then((outcome) => {
        setState(outcome);
        if (outcome.status !== 'sent') setText(sent);
      });
    });
  };

  const resting = text.trim() === '' && state.status !== 'sending';

  return (
    <div className="grid gap-2">
      <div data-mood-reply-live role="status" aria-live="polite">
        <ReplyStatus key={state.status} state={state} language={language} />
      </div>
      <form data-mood-reply onSubmit={submit} className="glass flex items-center gap-2 rounded-full p-1.5 ps-4">
        <input
          data-mood-reply-input
          value={text}
          onInput={(event) => {
            const value = (event.target as HTMLInputElement).value;
            setText(value);
            compose.setText(value);
          }}
          placeholder={placeholder}
          aria-label={placeholder}
          enterKeyHint="send"
          maxLength={2000}
          className="min-w-0 flex-1 bg-transparent py-2 text-body outline-none"
          style={{ color: 'var(--color-ios-ink)' }}
        />
        {text.trim() === '' ? null : <ComposeLanguageControl compose={compose} />}
        <button
          type="submit"
          data-mood-reply-send
          disabled={resting}
          aria-busy={state.status === 'sending' ? true : undefined}
          aria-label={moodComposeText(language, 'mood.page.reply.send')}
          className="relative grid size-11 shrink-0 place-items-center rounded-full"
          style={{ backgroundColor: 'var(--color-ios-card)', color: resting ? 'var(--color-ios-ink-3)' : 'var(--color-ios-on-brand)' }}
        >
          <span
            data-send-brand=""
            aria-hidden="true"
            className="absolute inset-0 rounded-full"
            style={{ backgroundColor: 'var(--color-ios-brand)', opacity: resting ? 0 : 1, transition: 'opacity var(--motion-reduced-duration) var(--motion-reduced)' }}
          />
          <PopOn value={sentCount} className="relative grid place-items-center">
            <GlyphSvg glyph={DISCOVER_GLYPHS.paperPlaneTilt} size={20} />
          </PopOn>
        </button>
      </form>
      {question}
    </div>
  );
}

export function MoodPageBody({
  view,
  banner,
  accent,
  language,
  mine,
  onClose,
  onSend,
  compose,
  rainScheduler,
}: {
  readonly view: MoodPageView;
  readonly banner: MoodPageBanner;
  readonly accent: string;
  readonly language: InterfaceLanguage;
  readonly mine: boolean;
  readonly onClose: () => void;
  readonly onSend: (text: string, language: string) => Promise<MoodReplyOutcome>;
  readonly compose: ComposeLanguage;
  readonly rainScheduler?: RainScheduler;
}) {
  return (
    <main
      data-mood-page={view.postId}
      aria-label={`${moodComposeText(language, 'mood.page.label')} — ${view.authorName}`}
      className="h-app fixed inset-x-0 top-0 isolate flex flex-col overflow-hidden text-on-media"
    >
      <Backdrop banner={banner} accent={accent} />
      <MoodRain emoji={view.emoji} {...(rainScheduler === undefined ? {} : { scheduler: rainScheduler })} />

      <header className="relative flex shrink-0 items-center gap-3 px-4 pt-safe">
        <button
          type="button"
          data-mood-close
          onClick={onClose}
          aria-label={moodComposeText(language, 'mood.page.close')}
          className="glass mt-3 grid size-11 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: 'var(--color-ios-ink)', outlineColor: 'var(--color-on-media)' }}
        >
          <Glyph name="x" size={16} />
        </button>
      </header>

      <section className="relative grid flex-1 content-center justify-items-center gap-5 px-6 text-center">
        <span className="block rounded-full p-1" style={{ background: 'var(--color-on-media-2)', boxShadow: '0 12px 40px var(--color-scrim-soft)' }}>
          {/* L'humeur est la page elle-même : l'avatar ne la redit pas (#25388). */}
          <PeerAvatar
            presenceKey={mine ? undefined : view.authorId}
            withMood={false}
            initials={initialsOf(view.authorName)}
            color={accent}
            size={AVATAR_SIZE}
            name={view.authorName}
            {...(view.avatar === null ? {} : { src: view.avatar })}
            {...(banner.ring === null ? {} : { ring: banner.ring, ringOutset: true })}
          />
        </span>
        <p className="text-thread font-semibold" style={{ textShadow: '0 1px 8px var(--color-scrim)' }}>
          {view.authorName}
        </p>
        <figure data-mood-card className="glass grid max-w-md justify-items-center gap-2 rounded-hero px-6 py-5" style={{ color: 'var(--color-ios-ink)' }}>
          <span data-mood-emoji aria-hidden={view.text === '' ? undefined : true} style={{ fontSize: 64, lineHeight: 1 }}>
            {view.emoji}
          </span>
          {view.text === '' ? null : (
            <blockquote
              data-mood-text
              className="max-w-prose whitespace-pre-wrap break-words text-title font-semibold italic"
              {...(view.language === undefined ? {} : { lang: view.language })}
              dir="auto"
            >
              {view.text}
            </blockquote>
          )}
        </figure>
      </section>

      <footer className="relative shrink-0 px-4 pb-safe">
        <div className="mx-auto max-w-xl pb-3">{mine ? null : <ReplyField language={language} onSend={onSend} compose={compose} />}</div>
      </footer>
    </main>
  );
}
