import type { CallCaptureEventKind } from '@meeshy/shared/types/call-capture';
import type { CSSProperties } from 'react';

import { GlyphSvg, type GlyphShape } from '@/components/glyph';
import { CALL_JOURNAL_GLYPHS as G } from '@/components/glyphs-call-journal';
import { translate } from '@/lib/i18n-catalog';
import { interfaceDirection } from '@/lib/inline-interface-language-bootstrap.js';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **UNE CAPTURE, DITE DANS LE JOURNAL** (#16665, loi 13) — « Awa a capturé
 * l'écran », « Awa enregistre l'écran », « L'enregistrement de l'appel a
 * commencé » ou « … s'est arrêté ». La phrase est à l'encre SECONDAIRE et ne
 * prend jamais de couleur d'auteur ; seul le pseudo garde la sienne (loi 4).
 * Partagée par le Journal vivant, le bandeau des sous-titres et le journal
 * d'après l'appel : chacun remet l'encre du pseudo propre à son fond.
 *
 * Une note est une phrase de l'INTERFACE, pas une parole : son hôte lui donne
 * la direction de la langue d'interface (`noteDirection`), jamais `dir="auto"`,
 * qui la lirait depuis le pseudo.
 *
 * #24130 — chaque sorte servie (l'arrêt d'un enregistrement d'écran, le partage
 * d'écran, le micro et la caméra) a sa phrase ET son icône, décorative : la ligne
 * se lit par sa phrase. Un geste de MOI se dit « Moi · a coupé son micro », dans
 * le Journal comme dans le bandeau.
 */

export const noteDirection = (language: InterfaceLanguage): 'rtl' | 'ltr' => interfaceDirection(language);

export type JournalNoteView = { readonly kind: CallCaptureEventKind; readonly name: string | null; readonly mine?: boolean };

/** L'action seule : la phrase se compose « pseudo action » dans les sept langues, et le bandeau « pseudo · action ». */
const ACTION = {
  screenshot: 'callJournal.capture.screenshot',
  recording: 'callJournal.capture.recording',
  'recording-stopped': 'callJournal.capture.recordingStopped',
  'screen-share-started': 'callJournal.screenShare.started',
  'screen-share-stopped': 'callJournal.screenShare.stopped',
  'audio-off': 'callJournal.audio.off',
  'audio-on': 'callJournal.audio.on',
  'video-off': 'callJournal.video.off',
  'video-on': 'callJournal.video.on',
} as const;

const MOMENT = {
  'call-recording-started': 'callJournal.recording.started',
  'call-recording-stopped': 'callJournal.recording.stopped',
} as const;

const ICON: Readonly<Record<CallCaptureEventKind, GlyphShape>> = {
  screenshot: G.aperture,
  recording: G.record,
  'recording-stopped': G.stopCircle,
  'screen-share-started': G.monitorArrowUp,
  'screen-share-stopped': G.monitor,
  'call-recording-started': G.recordFill,
  'call-recording-stopped': G.stop,
  'audio-off': G.microphoneSlash,
  'audio-on': G.microphone,
  'video-off': G.videoCameraSlash,
  'video-on': G.videoCamera,
};

const isMoment = (kind: CallCaptureEventKind): kind is keyof typeof MOMENT => kind in MOMENT;

const nameOf = (language: InterfaceLanguage, note: JournalNoteView): string =>
  note.mine === true ? translate(language, 'callCaptions.self') : (note.name ?? translate(language, 'callCaptions.participant'));

/** L'icône de la sorte, à la taille du texte : décorative, la phrase dit tout. */
function NoteIcon({ kind }: { readonly kind: CallCaptureEventKind }) {
  return (
    <span className="me-1 inline-flex align-[-0.125em]" aria-hidden="true" data-call-journal-note-icon={kind}>
      <GlyphSvg glyph={ICON[kind]} size={14} />
    </span>
  );
}

type NameInk = { readonly style: CSSProperties; readonly className?: string };

/** Le pseudo isolé (`<bdi>`) : un nom latin dans une phrase arabe, ou l'inverse, garde sa place. */
function Name({ text, suffix, ink }: { readonly text: string; readonly suffix?: string; readonly ink: NameInk }) {
  return (
    <strong className={ink.className} style={ink.style} data-call-journal-note-name="">
      <bdi>{text}</bdi>
      {suffix}
    </strong>
  );
}

/** La phrase entière : « Awa a capturé l'écran » ; un geste de moi, « Moi · a coupé son micro ». */
export function JournalNoteSentence({ note, language, ink }: { readonly note: JournalNoteView; readonly language: InterfaceLanguage; readonly ink: NameInk }) {
  if (note.mine === true) return <JournalNoteCaption note={note} language={language} ink={ink} />;
  return (
    <>
      <NoteIcon kind={note.kind} />
      {isMoment(note.kind) ? (
        translate(language, MOMENT[note.kind])
      ) : (
        <>
          <Name text={nameOf(language, note)} ink={ink} /> {translate(language, ACTION[note.kind])}
        </>
      )}
    </>
  );
}

/** La forme du bandeau (R1) : « Karim · a capturé l'écran », le pseudo et son point à sa couleur. */
export function JournalNoteCaption({ note, language, ink }: { readonly note: JournalNoteView; readonly language: InterfaceLanguage; readonly ink: NameInk }) {
  return (
    <>
      <NoteIcon kind={note.kind} />
      {isMoment(note.kind) ? (
        translate(language, MOMENT[note.kind])
      ) : (
        <>
          <Name text={nameOf(language, note)} suffix=" · " ink={ink} />
          {translate(language, ACTION[note.kind])}
        </>
      )}
    </>
  );
}
