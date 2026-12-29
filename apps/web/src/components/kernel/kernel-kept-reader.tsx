import type { KernelKeptMessageBody, KernelKeptPiece } from '@meeshy/shared/types/kernel-kept';
import { authorAccentColor } from '@meeshy/shared/utils/conversation-colors';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';

import { AvatarFace } from '@/components/avatar-face';
import { GlyphSvg } from '@/components/glyph';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { RichText } from '@/components/rich-text';
import type { Served } from '@/lib/api/prism';
import { translate } from '@/lib/i18n-catalog';
import type { KernelChatsDoor, KernelChatsPlace } from '@/lib/kernel/kernel-chats-door';
import { tracksLinks } from '@/lib/kernel/kernel-kept-links';
import { blobOfPiece, originalPieces, portraitOf, servedKept, textOf, trackOf, translatedInto } from '@/lib/kernel/kernel-kept-message';
import type { KernelEntry, KernelLibrary } from '@/lib/kernel/kernel-library';
import { chosenKernelName, shownKernelName } from '@/lib/kernel/kernel-names';
import { coqueCourante } from '@/lib/native-shell';
import { initialsOf } from '@/lib/view/conversation';
import { spokenLanguageName } from '@/lib/view/language-name';
import { mapsUrlOf } from '@/lib/view/message-body';
import { useDisplayLanguages } from '@/lib/view/use-display-languages';
import { useReaderLanguages } from '@/lib/view/use-reader';

import { dayOf, kindOf } from './kernel-kept-list';
import { KernelOpenConversation } from './kernel-open-conversation';
import { CARD, FOCUS, INK, INK_2, QUIET_FOCUS, TextButton, useBlobUrl, useFocusWhenLost, useKernelText } from './kernel-parts';
import { ContentProblem, previewOf, Shown, useContent, ViewerFrame } from './kernel-viewer';

type Message = KernelKeptMessageBody;
type Spoken = { readonly message: Message; readonly languages: readonly string[] };

const NO_MENTIONS: readonly string[] = [];
const WRITTEN = 'whitespace-pre-wrap break-words';

/** Les adresses s'ouvrent, sauf un lien suivi resté inconnu (il dirait qui ouvre quoi) et celles d'un invité (#10286). */
function KeptText({ said, message, ...rest }: { readonly said: Served; readonly message: Message; readonly 'data-kernel-kept-text'?: boolean }) {
  const isInert = message.author.isGuest === true || tracksLinks(said.text);
  return <RichText text={said.text} dir="auto" {...(said.language ? { lang: said.language } : {})} mentions={NO_MENTIONS} links={isInert ? 'plain' : 'live'} className={`${WRITTEN} text-body`} style={INK} {...rest} />;
}

const PORTRAIT = 44;

/** Qui l'a écrit, et quand. Son visage est celui de la copie : rien ne se redemande. */
function Author({ message }: { readonly message: Message }) {
  const text = useKernelText();
  const { author, sentAt } = message;
  const portrait = useBlobUrl(useMemo(() => portraitOf(message), [message]));
  const name = author.displayName || text.say('kernel.kept.author.unknown');
  const sent = text.say('kernel.kept.sentOn', dayOf(text, sentAt));
  return (
    <div data-kernel-kept-author className="flex items-center gap-3">
      <AvatarFace size={PORTRAIT} initials={initialsOf(name)} color={authorAccentColor(author.userId, name)} {...(portrait === null ? {} : { src: portrait })} />
      <div className="grid min-w-0">
        <p dir="auto" className="break-words text-body font-semibold" style={INK}>{name}</p>
        <p className="text-caption" style={INK_2}>{author.isGuest === true ? `${text.say('kernel.kept.author.guest')} · ${sent}` : sent}</p>
      </div>
    </div>
  );
}

const StickerImage = lazy(async () => ({ default: (await import('@/components/sticker-ref-view')).StickerRefView }));
const STICKER_SIDE = 160;

/** Gardé par sa référence, son image vient d'ailleurs : rien ne se lit avant un toucher. Celle d'un fournisseur ne se lit pas encore ici (#23223). */
function Sticker({ sticker, languages }: { readonly sticker: NonNullable<Message['sticker']>; readonly languages: readonly string[] }) {
  const text = useKernelText();
  const root = useRef<HTMLDivElement>(null);
  const [isAsked, setIsAsked] = useState(false);
  useFocusWhenLost(root, String(isAsked));
  const { ref, emoji, alt } = sticker;
  const said = [emoji, alt, ref?.kind === 'provider' ? ref.title : undefined].find((one) => one !== undefined && one.trim() !== '') ?? text.say('kernel.kept.kind.sticker');
  const still = <p dir="auto" className={emoji === undefined ? 'text-body' : 'text-hero'} style={INK}>{said}</p>;
  if (ref?.kind !== 'pack' && ref?.kind !== 'user') return still;
  return (
    <div ref={root} tabIndex={-1} className={`grid justify-items-start gap-2 ${QUIET_FOCUS}`}>
      {isAsked ? (
        <Suspense fallback={<div style={{ height: STICKER_SIDE }} />}>
          <StickerImage reference={ref} side={STICKER_SIDE} alt={said} fallback={still} prism={languages} />
        </Suspense>
      ) : (
        <>
          {still}
          <div className="-ms-4"><TextButton data="show-sticker" onClick={() => setIsAsked(true)}>{text.say('kernel.kept.loadSticker')}</TextButton></div>
        </>
      )}
    </div>
  );
}

/** Une pièce : une photo, une vidéo, un vocal et ce qu'il dit, sinon un fichier à télécharger. */
function Piece({ content, piece, message, languages }: Spoken & { readonly content: Blob; readonly piece: KernelKeptPiece }) {
  const text = useKernelText();
  const said = piece.transcript === undefined ? null : servedKept(piece.transcript, languages);
  const caption = piece.caption === undefined ? null : servedKept(piece.caption, languages);
  const played = trackOf(message, piece, said);
  const blob = useMemo(() => blobOfPiece(content, played), [content, played]);
  const url = useBlobUrl(blob);
  const [isUnreadable, setIsUnreadable] = useState(false);
  const preview = isUnreadable || piece.role !== 'original' ? null : previewOf(played.mimeType, blob);
  const kind = kindOf(text, preview === null || preview === 'text' ? 'file' : preview).name;
  const chosen = chosenKernelName(piece.name ?? '', piece.mimeType) ?? piece.title;
  const name = chosen ?? kind;
  const fileName = chosen ?? shownKernelName({ name: piece.name ?? '', mimeType: played.mimeType, addedAtMs: Date.parse(message.sentAt) }, text);
  const alt = piece.alt === undefined ? null : servedKept(piece.alt, languages).text;
  return (
    <figure data-kernel-piece className="grid justify-items-center gap-2">
      {url === null ? null : <Shown name={fileName} label={alt || kind} blob={blob} url={url} preview={preview} isPiece onUnreadable={() => setIsUnreadable(true)} />}
      <figcaption className="grid w-full gap-1 text-body" style={INK}>
        {preview === null || preview === 'text' ? <span dir="auto" className="break-words font-medium">{name}</span> : null}
        {said === null || said.text === '' ? null : <span dir="auto" lang={said.language || undefined} className={WRITTEN}>{said.text}</span>}
        {caption === null || caption.text === '' ? null : <KeptText said={caption} message={message} />}
      </figcaption>
    </figure>
  );
}

/** Le message se lit déjà ; ses pièces arrivent d'un seul tenant. */
function Pieces({ library, entry, ...spoken }: Spoken & { readonly library: KernelLibrary; readonly entry: KernelEntry }) {
  const text = useKernelText();
  const [tries, setTries] = useState(0);
  const content = useContent(library, entry, tries);
  if (content.kind === 'failed') return <ContentProblem problem={content.problem} onRetry={() => setTries((count) => count + 1)} />;
  if (content.kind === 'ready') return originalPieces(spoken.message).map((piece) => <Piece key={piece.offset} content={content.blob} piece={piece} {...spoken} />);
  return (
    <div className="grid place-items-center py-8">
      <MeeshyProgressRing progress={content.fraction} label={kindOf(text, spoken.message.messageType).name} diameter={64} tint={{ solid: 'var(--color-ios-brand)' }} />
    </div>
  );
}

function Quote({ quote }: { readonly quote: NonNullable<Message['quote']> }) {
  const text = useKernelText();
  const isKnown = ['message', 'story', 'mood'].includes(quote.kind) && quote.withheld !== true;
  return (
    <blockquote dir="auto" className="grid gap-1 rounded-field px-4 py-3 text-caption" style={{ ...CARD, ...INK_2 }}>
      {quote.kind === 'story' || quote.kind === 'mood' ? <span>{text.say(`kernel.kept.quote.${quote.kind}`)}</span> : null}
      {isKnown ? <span className="font-semibold">{quote.author}</span> : <span>{text.say('kernel.kept.quote.withheld')}</span>}
      {isKnown ? <span className="line-clamp-6 whitespace-pre-wrap break-words">{quote.emoji ?? quote.text}</span> : null}
    </blockquote>
  );
}

function Poll({ poll }: { readonly poll: NonNullable<Message['poll']> }) {
  const text = useKernelText();
  return (
    <div className="grid gap-3 rounded-field px-4 py-3 text-body" style={{ ...CARD, ...INK }}>
      <p dir="auto" className="font-semibold">{poll.question}</p>
      {poll.closedAt === undefined ? null : <p className="text-caption" style={INK_2}>{text.say('kernel.kept.poll.closed')}</p>}
      <ul className="grid gap-2">
        {poll.options.map(({ text: option, votes, mine }, at) => (
          <li key={at} className="flex items-center gap-2">
            <span aria-hidden="true" style={mine ? { color: 'var(--color-ios-brand)' } : INK_2}>
              <GlyphSvg glyph={mine ? KERNEL_GLYPHS.checkCircle : KERNEL_GLYPHS.circle} size={20} />
            </span>
            <span dir="auto" className="min-w-0 flex-1 break-words">{option}</span>
            {mine ? <span className="sr-only">{text.say('kernel.kept.poll.mine')}</span> : null}
            {votes === undefined ? null : <span className="tabular-nums" style={INK_2}>{votes.toLocaleString(text.language)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Rien ne part vers une carte sans un toucher. */
function Place({ place }: { readonly place: NonNullable<Message['place']> }) {
  const { language } = useKernelText();
  const { latitude, longitude, name, address } = { ...place, name: place.name ?? null, address: place.address ?? null };
  return (
    <a href={mapsUrlOf({ latitude, longitude, name, address }, { platform: coqueCourante()?.getPlatform?.() })} target="_blank" rel="noopener noreferrer" className={`btn-press-fade grid gap-1 rounded-field px-4 py-3 text-body ${FOCUS}`} style={{ ...CARD, ...INK, outlineColor: 'var(--color-ios-brand)' }}>
      <span dir="auto" className="font-semibold">{name ?? translate(language, 'message.location.shared')}</span>
      {address === null ? null : <span dir="auto" className="text-caption" style={INK_2}>{address}</span>}
      <span className="text-caption font-semibold" style={{ color: 'var(--color-ios-brand)' }}>{translate(language, 'message.location.open')}</span>
    </a>
  );
}

/** Ce que l'écran montre de lui-même, et l'autre version quand la copie la tient. */
function useVersions(message: Message) {
  const { language } = useKernelText();
  const resting = useDisplayLanguages();
  const { languages: own } = useReaderLanguages();
  const [isOther, setIsOther] = useState(false);
  const isTranslated = translatedInto(message, resting) !== null;
  const target = translatedInto(message, isTranslated ? resting : own);
  const languages = !isOther ? resting : isTranslated ? [] : own;
  if (target === null) return { languages, flip: null };
  const label = isTranslated === isOther ? translate(language, 'translation.action.see', { language: spokenLanguageName(target) }) : translate(language, 'translation.action.original');
  return { languages, flip: { label, act: () => setIsOther(!isOther) } };
}

type ReaderProps = { readonly library: KernelLibrary; readonly entry: KernelEntry; readonly message: Message; readonly chats: KernelChatsDoor; /** Referme le Kernel, puis ouvre la conversation. */ readonly onOpenConversation: (place: KernelChatsPlace) => void; readonly onDelete?: () => void; readonly onClose: () => void };

/** Un message gardé, en entier : la copie se lit même quand l'original a disparu (#26055). */
export function KernelKeptReader({ library, entry, message, chats, onOpenConversation, onDelete, onClose }: ReaderProps) {
  const text = useKernelText();
  const { languages, flip } = useVersions(message);
  const { sticker, forward, quote, poll, place, editedAt } = message;
  const written = textOf(message);
  const said = written === null || poll !== undefined || sticker !== undefined ? null : servedKept(written, languages);
  return (
    <ViewerFrame entry={entry} title={text.say('kernel.kept.kind.text')} onDelete={onDelete} onClose={onClose}>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <article className="mx-auto grid w-full max-w-2xl gap-4">
          <Author message={message} />
          {forward === undefined ? null : <p dir="auto" className="text-caption" style={INK_2}>{forward.author === undefined ? text.say('kernel.kept.forwarded') : text.say('kernel.kept.forwarded.from', forward.author)}</p>}
          {quote === undefined ? null : <Quote quote={quote} />}
          {sticker === undefined || message.pieces.length > 0 ? null : <Sticker sticker={sticker} languages={languages} />}
          {message.pieces.length === 0 ? null : <Pieces library={library} entry={entry} message={message} languages={languages} />}
          {said === null ? null : <KeptText said={said} message={message} data-kernel-kept-text />}
          {flip === null ? null : <div className="-ms-4"><TextButton onClick={flip.act}>{flip.label}</TextButton></div>}
          {poll === undefined ? null : <Poll poll={poll} />}
          {place === undefined ? null : <Place place={place} />}
          <p className="text-caption" style={INK_2}>
            {[editedAt === undefined ? null : text.say('kernel.kept.editedOn', dayOf(text, editedAt)), text.say('kernel.kept.keptOn', dayOf(text, message.keptAt))].filter(Boolean).join(' · ')}
          </p>
          <KernelOpenConversation origin={message.ref} chats={chats} onOpen={onOpenConversation} />
        </article>
      </div>
    </ViewerFrame>
  );
}
