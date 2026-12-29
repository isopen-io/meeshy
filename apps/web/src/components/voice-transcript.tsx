import { Fragment, useId, useMemo } from 'react';

import { isSameLanguage } from '@meeshy/shared/utils/language-normalize';
import { foldTranscript } from '@meeshy/shared/utils/voice-transcript';

import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { TRANSCRIPT_TEXT_OPACITY } from '@/lib/reading-mode/metrics';
import { KARAOKE_STYLE } from '@/lib/view/karaoke-style';
import { languageFlag } from '@/lib/view/language-flag';
import { spokenLanguageName } from '@/lib/view/language-name';
import { KARAOKE_TONE_MS, karaokeTone, segmentSeekTarget, type TimedSegment } from '@/lib/view/transcript-karaoke';
import { useUnfoldedRow } from '@/lib/view/unfold-store';

import { Glyph } from './glyph';

/**
 * CE QUI SE LIT SOUS LE LECTEUR D'UN VOCAL (#26780) — sa transcription, repliée
 * quand elle est longue (`foldTranscript`, la loi des trois clients), et son
 * pied : un drapeau par langue à gauche, le dépliant en bas à droite.
 *
 * Le pied reste quand la transcription manque : on change de langue sans elle.
 * Le karaoké se repère sur la transcription ENTIÈRE ; pliée, elle n'en montre
 * que le début. Le dépliage vit avec le fil (`unfold-store.ts`), par vocal :
 * changer de langue le garde, comme sortir de l'écran et revenir.
 */
export function VoiceTranscript({
  attachmentId,
  rowKey,
  text,
  lang,
  segments,
  active,
  seek,
  languages,
  heard,
  onListen,
  language,
}: {
  readonly attachmentId: string;
  /** La rangée du fil dont le haut ne bouge pas quand on déplie. */
  readonly rowKey: string | undefined;
  /** `null` : rien à lire. */
  readonly text: string | null;
  readonly lang: string | undefined;
  readonly segments: readonly TimedSegment[] | undefined;
  readonly active: number | null;
  readonly seek: (seconds: number) => void;
  /** Vide : une seule langue, ou un hôte où l'on ne choisit pas. */
  readonly languages: readonly string[];
  readonly heard: string;
  readonly onListen: (code: string) => void;
  readonly language: InterfaceLanguage;
}) {
  const transcriptId = useId();
  const { unfolded, unfold, fold } = useUnfoldedRow(`voice:${attachmentId}`, rowKey);
  const texts = useMemo(() => (text === null ? [] : segments === undefined ? [text] : segments.map((segment) => segment.text)), [text, segments]);
  const folded = useMemo(() => foldTranscript(texts), [texts]);
  const shown = unfolded ? texts : folded.shown;

  return (
    <>
      {text === null ? null : (
        <p
          id={transcriptId}
          data-transcript
          className="text-title"
          /* `TRANSCRIPT_TEXT_OPACITY`, jamais `META_TEXT_OPACITY` (revue #5805) : la transcription est le CONTENU servi par
             le Prisme. Segmentée, l'opacité descend sur CHAQUE mot (#7911) : posée sur le bloc, elle plafonnait l'actif. */
          {...(segments === undefined ? { style: { opacity: TRANSCRIPT_TEXT_OPACITY } } : {})}
          {...(lang !== undefined ? { lang } : {})}
        >
          {segments === undefined
            ? shown
            : shown.map((words, i) => {
                const tone = karaokeTone(i, active);
                return (
                  <Fragment key={`${segments[i]?.startMs}-${i}`}>
                    <span
                      data-karaoke={tone}
                      onClick={() => {
                        const target = segmentSeekTarget(segments, i);
                        if (target !== null) seek(target);
                      }}
                      className="cursor-pointer rounded-[4px] transition-[color,background-color,opacity]"
                      style={{ ...KARAOKE_STYLE[tone], transitionDuration: `${KARAOKE_TONE_MS}ms` }}
                    >
                      {words}
                    </span>{' '}
                  </Fragment>
                );
              })}
        </p>
      )}
      {languages.length === 0 && !folded.isLong ? null : (
        <div data-voice-foot className="mt-1.5 mb-2 flex items-end gap-2 last:mb-0">
          {languages.length === 0 ? null : <VoiceLanguages languages={languages} heard={heard} onListen={onListen} language={language} />}
          {folded.isLong ? (
            <button
              type="button"
              data-voice-unfold
              aria-expanded={unfolded}
              aria-controls={transcriptId}
              aria-label={translate(language, 'media.audio.transcript_full')}
              onClick={unfolded ? fold : unfold}
              className="btn-press tap-target-32 ms-auto grid h-8 w-11 shrink-0 place-items-center rounded-chip"
              style={{ backgroundColor: 'color-mix(in srgb, var(--accent) 14%, transparent)', color: 'var(--accent)' }}
            >
              <Glyph name="caretDown" size={16} className={`transition-transform motion-reduce:transition-none${unfolded ? ' rotate-180' : ''}`} />
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}

/** Un drapeau par langue écoutable. Celle qu'on entend se dit par `aria-pressed` et se souligne : jamais par la seule couleur. */
function VoiceLanguages({ languages, heard, onListen, language }: { readonly languages: readonly string[]; readonly heard: string; readonly onListen: (code: string) => void; readonly language: InterfaceLanguage }) {
  return (
    <div role="group" data-voice-languages aria-label={translate(language, 'media.audio.languages')} className="-ms-2 flex min-w-0 flex-wrap gap-x-1 gap-y-3">
      {languages.map((code) => {
        const flag = languageFlag(code);
        const isHeard = isSameLanguage(code, heard);
        return (
          <button
            key={code}
            type="button"
            data-voice-language={code}
            aria-pressed={isHeard}
            aria-label={translate(language, 'translation.action.listen', { language: spokenLanguageName(code) })}
            onClick={() => onListen(code)}
            className={`btn-press tap-target-32 grid h-8 min-w-10 place-items-center rounded-chip ${flag.isCode ? 'px-1 text-mini font-bold' : 'text-title'}`}
          >
            <span aria-hidden="true">{flag.text}</span>
            {isHeard ? <span aria-hidden="true" data-voice-language-mark className="absolute inset-x-2.5 bottom-1 h-0.5 rounded-full" style={{ backgroundColor: 'var(--accent)' }} /> : null}
          </button>
        );
      })}
    </div>
  );
}
