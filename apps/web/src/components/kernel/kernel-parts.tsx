import { isKernelCategory } from '@meeshy/shared/types/kernel-kept';
import { createContext, useContext, useEffect, useId, useMemo, useState, type ReactNode, type RefObject } from 'react';

import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { GlyphSvg, type GlyphShape } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelKey, KernelText } from '@/lib/i18n-kernel';
import type { Bytes } from '@/lib/kernel/bytes';
import type { KernelKeepLoss, KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelLinkTarget, KernelShelf } from '@/lib/kernel/kernel-kept';
import { shelfOfSeparate } from '@/lib/kernel/kernel-separate-shelves';
import type { KernelTab } from '@/lib/kernel/kernel-screen-laws';
import type { KernelCategory, KernelCodeFolder, KernelFolder } from '@/lib/kernel/kernel-wire';

const TextContext = createContext<KernelText | null>(null);
export const KernelTextProvider = TextContext.Provider;

export function useKernelText(): KernelText {
  const text = useContext(TextContext);
  if (text === null) throw new Error('KernelTextProvider absent');
  return text;
}

/** Le serveur garde aussi les messages, les publications et les communautés (#26081). Tu, rien n'en est montré. */
const KeepsMessagesContext = createContext(false);
export const KernelKeepsMessagesProvider = KeepsMessagesContext.Provider;
export const useKeepsMessages = (): boolean => useContext(KeepsMessagesContext);

/** Ce compte peut sortir un fichier du Kernel (#26949). Tu ou refusé, aucun téléchargement n'est montré. */
const MayExportContext = createContext(false);
export const KernelMayExportProvider = MayExportContext.Provider;
export const useMayExport = (): boolean => useContext(MayExportContext);

export const TAB_NAMES: Readonly<Record<KernelTab, KernelKey>> = {
  RECENTS: 'kernel.home.recents',
  CONVERSATIONS: 'kernel.web.conversations',
  PUBLICATIONS: 'kernel.web.space.post',
  COMMUNITIES: 'kernel.web.communities',
  IMAGE: 'kernel.category.image',
  VIDEO: 'kernel.category.video',
  DOCUMENT: 'kernel.category.document',
  AUDIO: 'kernel.category.audio',
};

/** Un genre gardé à part porte le nom de sa puce. */
export const folderName = (folder: KernelCodeFolder): KernelKey => TAB_NAMES[isKernelCategory(folder) ? folder : shelfOfSeparate(folder)];

export const CATEGORY_GLYPHS: Readonly<Record<KernelCategory | KernelShelf, GlyphShape>> = {
  IMAGE: GLYPHS.image,
  VIDEO: KERNEL_GLYPHS.videoCamera,
  DOCUMENT: KERNEL_GLYPHS.fileText,
  AUDIO: KERNEL_GLYPHS.musicNote,
  CONVERSATIONS: KERNEL_GLYPHS.chatCircle,
  PUBLICATIONS: GLYPHS.linkSimple,
  COMMUNITIES: GLYPHS.users,
};

/** `KernelCategoryLabel.tint` et `KernelKeptLabel.tint` d'iOS. */
export const CATEGORY_TINTS: Readonly<Record<KernelCategory | KernelShelf, string>> = {
  IMAGE: 'var(--ios-tile-photo)',
  VIDEO: 'var(--ios-tile-voice)',
  DOCUMENT: 'var(--ios-tile-file)',
  AUDIO: 'var(--ios-tile-location)',
  CONVERSATIONS: 'var(--ios-tile-camera)',
  PUBLICATIONS: 'var(--ios-tile-coral)',
  COMMUNITIES: 'var(--ios-tile-teal)',
};

const POST_KINDS: Readonly<Record<string, KernelKey>> = { STORY: 'kernel.web.kind.story', REEL: 'kernel.web.kind.reel', STATUS: 'kernel.web.kind.mood' };

/** Ce qu'un lien gardé désigne, en un mot. */
export const kindName = (link: KernelLinkTarget): KernelKey => (link.kind === 'community' ? 'kernel.web.kind.community' : POST_KINDS[link.type] ?? 'kernel.web.kind.post');

const PROBLEMS: Readonly<Record<KernelProblem, KernelKey>> = {
  unavailable: 'kernel.error.unavailable',
  'no-answer': 'kernel.error.noAnswer',
  offline: 'kernel.web.offline',
  locked: 'kernel.error.locked',
  password: 'kernel.error.password',
  'password-not-set': 'kernel.destroy.needsPassword',
  'too-many-attempts': 'kernel.error.passwordAttempts.later',
  'too-many-code-changes': 'kernel.error.codeChanges',
  'category-closed': 'kernel.error.categoryClosed',
  'apart-not-emptied': 'kernel.kept.apartNotEmptied',
  'code-not-proven': 'kernel.error.codeNotProven',
  destroyed: 'kernel.error.destroyed',
  interrupted: 'kernel.error.interrupted',
  'opening-in-progress': 'kernel.error.in_progress',
  full: 'kernel.error.full',
  'too-large': 'kernel.keep.tooLarge',
  'position-refused': 'kernel.web.positionRefused',
  'not-recoverable': 'kernel.forgot.unavailable',
  generic: 'kernel.error.generic',
  'kept:gone': 'kernel.kept.refusal.gone',
  'kept:protected': 'kernel.kept.refusal.protected',
  'kept:livePlace': 'kernel.kept.refusal.livePlace',
  'kept:notAPerson': 'kernel.kept.refusal.notAPerson',
  'kept:notSent': 'kernel.kept.refusal.notSent',
  'kept:undecrypted': 'kernel.web.kept.undecrypted',
  'kept:unknownType': 'kernel.kept.refusal.unknownType',
  'message-too-large': 'kernel.kept.tooLarge',
  'file-changed': 'kernel.web.fileChanged',
};

export const problemText = (text: KernelText, problem: KernelProblem): string => text.say(PROBLEMS[problem]);

/** Ce qui vient d'être gardé, dit une fois : leur nombre, le dossier du média, le message ou le lien ; puis combien étaient déjà là. */
export function keptText(text: KernelText, kept: readonly KernelFolder[], already: number, isMessage = false): readonly [string, ...string[]] {
  const [folder] = kept;
  if (folder === undefined) return [text.say('kernel.kept.already')];
  const one = isKernelCategory(folder) ? text.say('kernel.keep.done', text.say(TAB_NAMES[folder])) : text.say(isMessage ? 'kernel.kept.done' : 'kernel.bookmark.done');
  const said = kept.length > 1 ? text.count('kernel.web.keep.doneMany', kept.length) : one;
  return already === 0 ? [said] : [said, text.say('kernel.keep.already.count', already)];
}

/** Pourquoi un message n'a pas été gardé : son brouillon est effacé, on repart de la conversation. */
export function lossText(text: KernelText, loss: KernelKeepLoss): string {
  if (loss === 'not-kept') return text.say('kernel.kept.notKept');
  return loss === 'unconfirmed' ? text.say('kernel.kept.unconfirmed') : problemText(text, loss);
}

/** La même chose sur une ligne : la pilule des retours n'en montre qu'une. */
export const keptPhrase = (...said: Parameters<typeof keptText>): string => keptText(...said).join(' · ');

export const INK = { color: 'var(--color-ios-ink)' } as const;
export const INK_2 = { color: 'var(--color-ios-ink-2)' } as const;
export const CARD = { backgroundColor: 'var(--color-ios-card)' } as const;
export const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

/** Ce que dit une ligne sous son titre. Un extrait, écrit par quelqu'un d'autre, a son propre sens : collé à une date arabe, un texte latin se couperait par son début. */
export const DetailLine = ({ facts, excerpt = '' }: { readonly facts: string; readonly excerpt?: string | undefined }) =>
  excerpt === '' ? (
    <span dir="auto" className="truncate text-caption" style={INK_2}>
      {facts}
    </span>
  ) : (
    <span className="flex min-w-0 text-caption" style={INK_2}>
      <span className="shrink-0 whitespace-pre">{`${facts} · `}</span>
      <span dir="auto" className="truncate">
        {excerpt}
      </span>
    </span>
  );

export function HeaderButton({ glyph, label, onClick, data, mirrored = false }: { readonly glyph: GlyphShape; readonly label: string; readonly onClick: () => void; readonly data?: string; readonly mirrored?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} data-kernel-action={data} onClick={onClick} className={`${CHROME_ACTION_HIT_CLASS} ${FOCUS}`} style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}>
      <ChromeActionDisc>
        <GlyphSvg glyph={glyph} size={16} {...(mirrored ? { className: 'rtl:-scale-x-100' } : {})} />
      </ChromeActionDisc>
    </button>
  );
}

export function TextButton({ children, onClick, disabled = false, danger = false, data }: { readonly children: ReactNode; readonly onClick: () => void; readonly disabled?: boolean; readonly danger?: boolean; readonly data?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} data-kernel-action={data} className={`btn-press rounded-chip px-4 text-body font-medium disabled:opacity-50 ${FOCUS}`} style={{ minHeight: 44, color: danger ? 'var(--color-error)' : 'var(--color-ios-brand)' }}>
      {children}
    </button>
  );
}

/** Un réglage qui s'allume et s'éteint, et la phrase qui dit ce qu'il fait. */
export function SettingSwitch({ label, detail, isOn, onFlip, disabled, data, children }: { readonly label: string; readonly detail: string; readonly isOn: boolean; readonly onFlip: () => void; readonly disabled: boolean; readonly data: string; readonly children?: ReactNode }) {
  const detailId = useId();
  return (
    <section className="grid gap-2">
      <button type="button" role="switch" aria-checked={isOn} aria-describedby={detailId} disabled={disabled} data-kernel-setting={data} onClick={onFlip} className={`btn-press-fade flex w-full items-center justify-between gap-3 rounded-card px-4 text-start text-body disabled:opacity-60 ${FOCUS}`} style={{ minHeight: 52, ...CARD, ...INK }}>
        {label}
        <span style={isOn ? { color: 'var(--color-ios-brand)' } : INK_2}>
          <GlyphSvg glyph={isOn ? KERNEL_GLYPHS.checkCircle : KERNEL_GLYPHS.circle} size={20} />
        </span>
      </button>
      <p id={detailId} className="px-4 text-caption" style={INK_2}>
        {detail}
      </p>
      {children}
    </section>
  );
}

/** Un conteneur qui prend le focus sans se cerner : `:focus-visible` pose un anneau ET un halo, les deux s'éteignent. */
export const QUIET_FOCUS = 'outline-none focus-visible:shadow-none';

/** Le geste qui a mené ici a emporté son bouton : le focus vient au contenu, à chaque `turn`. S'il est ailleurs, il y reste. */
export function useFocusWhenLost(ref: RefObject<HTMLElement | null>, turn = ''): void {
  useEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, [ref, turn]);
}

/** Une liste qui n'a pas pu se charger : ce qui bloque, et le geste qui la redemande quand il peut aboutir. */
export function LoadProblem({ message, onRetry, data = 'load-retry' }: { readonly message: string; readonly onRetry: (() => void) | null; readonly data?: string }) {
  const text = useKernelText();
  return (
    <div data-load-problem className="grid justify-items-center gap-1 py-4 text-center">
      <p role="alert" className="text-body" style={INK_2}>
        {message}
      </p>
      {onRetry === null ? null : (
        <TextButton data={data} onClick={onRetry}>
          {text.say('kernel.retry')}
        </TextButton>
      )}
    </div>
  );
}

/** Un écran centré : une figure, un titre, une phrase, puis ce qu'on peut faire. */
export function KernelNoticeView({ glyph, title, body, danger = false, children }: { readonly glyph: GlyphShape; readonly title: string; readonly body?: string | undefined; readonly danger?: boolean; readonly children?: ReactNode }) {
  return (
    <section className="mx-auto grid w-full max-w-md justify-items-center gap-4 py-8 text-center">
      <span aria-hidden="true" className="grid size-16 place-items-center rounded-full" style={{ ...CARD, color: danger ? 'var(--color-error)' : 'var(--color-ios-brand)' }}>
        <GlyphSvg glyph={glyph} size={28} />
      </span>
      <h2 className="text-thread font-semibold" style={INK} tabIndex={-1}>
        {title}
      </h2>
      {body === undefined ? null : (
        <p className="text-body" style={INK_2}>
          {body}
        </p>
      )}
      {children === undefined ? null : <div className="grid w-full gap-2">{children}</div>}
    </section>
  );
}

/** L'adresse `blob:` d'un contenu en clair vit exactement le temps de ce qui l'affiche. */
export function useBlobUrl(source: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (source === null) return setUrl(null);
    const made = URL.createObjectURL(source);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [source]);
  return url;
}

/** La vignette d'un élément, lue dans son manifeste : en mémoire, le temps de l'afficher. */
export function useThumbnailUrl(thumbnail: Bytes | undefined): string | null {
  return useBlobUrl(useMemo(() => (thumbnail === undefined ? null : new Blob([thumbnail], { type: 'image/jpeg' })), [thumbnail]));
}

/** La pastille numérotée d'un élément retenu : la même sur mes Scènes et dans My Kernel. */
export function RankBadge({ rank, tint = 'var(--accent)' }: { readonly rank: number; readonly tint?: string }) {
  const { language } = useKernelText();
  return (
    <span aria-hidden="true" data-kernel-rank={rank} className="grid size-6 shrink-0 place-items-center rounded-full text-chip font-bold tabular-nums text-ios-on-brand" style={{ backgroundColor: tint }}>
      {rank.toLocaleString(language)}
    </span>
  );
}

/** Le rang d'un élément retenu, dit au lecteur d'écran : sa pastille n'est qu'un dessin. */
export const rankSaid = (text: KernelText, rank: number | null): string | null => (rank === null || rank === 0 ? null : text.say('kernel.web.rank', rank));

export const SelectionMark = ({ rank }: { readonly rank: number }) =>
  rank > 0 ? (
    <RankBadge rank={rank} tint="var(--color-ios-brand)" />
  ) : (
    <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center" style={{ color: 'var(--color-ios-brand)' }}>
      <GlyphSvg glyph={KERNEL_GLYPHS.circle} size={22} />
    </span>
  );
