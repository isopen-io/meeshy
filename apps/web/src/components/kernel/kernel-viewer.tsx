import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelEntry, KernelLibrary } from '@/lib/kernel/kernel-library';
import { shownKernelName } from '@/lib/kernel/kernel-names';
import { ActionButton } from '@/routes/link-page-parts';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

import { KernelAddedWithoutCode } from './kernel-deposit-parts';
import { HeaderButton, INK, KernelNoticeView, problemText, QUIET_FOCUS, useBlobUrl, useKernelText, useMayExport } from './kernel-parts';

type Content = { readonly kind: 'loading'; readonly fraction: number } | { readonly kind: 'ready'; readonly blob: Blob } | { readonly kind: 'failed'; readonly problem: KernelProblem };

/** Au-delà, un texte se télécharge plutôt que de figer l'écran. */
const READABLE_TEXT = 512 * 1024;

/** Le clair d'un fichier, tenu tant que la visionneuse est là ; la fermer arrête sa lecture. */
export function useContent(library: KernelLibrary, entry: KernelEntry, tries: number): Content {
  const [content, setContent] = useState<Content>({ kind: 'loading', fraction: 0 });
  useEffect(() => {
    const reading = new AbortController();
    setContent({ kind: 'loading', fraction: 0 });
    void library.content(entry, (fraction) => !reading.signal.aborted && setContent({ kind: 'loading', fraction }), reading.signal).then((read) => {
      if (!reading.signal.aborted) setContent('blob' in read ? { kind: 'ready', blob: read.blob } : { kind: 'failed', problem: read.problem });
    });
    return () => reading.abort();
  }, [library, entry, tries]);
  return content;
}

function PlainText({ blob }: { readonly blob: Blob }) {
  const [plain, setPlain] = useState('');
  useEffect(() => {
    let isHere = true;
    void blob.text().then((read) => isHere && setPlain(read));
    return () => {
      isHere = false;
    };
  }, [blob]);
  return (
    <pre tabIndex={0} dir="auto" className="max-h-full w-full max-w-3xl overflow-auto whitespace-pre-wrap break-words p-4 font-sans text-body" style={INK} data-kernel-shown="text">
      {plain}
    </pre>
  );
}

type Preview = 'image' | 'video' | 'audio' | 'text';

/** Ce que l'app sait montrer d'un contenu ; le reste se télécharge, pour qui peut exporter. */
export const previewOf = (mimeType: string, blob: Blob): Preview | null => {
  const family = mimeType.split('/')[0];
  if (family === 'image' || family === 'video' || family === 'audio') return family;
  return family === 'text' && blob.size <= READABLE_TEXT ? 'text' : null;
};

const save = (url: string, name: string): void => {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
};

type ShownProps = {
  readonly name: string;
  /** Ce que dit le lecteur d'écran, quand le nom du fichier ne dit rien. */
  readonly label?: string;
  readonly blob: Blob;
  readonly url: string;
  readonly preview: Preview | null;
  /** Une pièce parmi d'autres : elle ne part pas seule, et laisse voir la suite. */
  readonly isPiece?: boolean;
  readonly onUnreadable: () => void;
};

export function Shown({ name, label = name, blob, url, preview, isPiece = false, onUnreadable: failed }: ShownProps) {
  const text = useKernelText();
  const mayExport = useMayExport();
  const fitted = `max-w-full object-contain ${isPiece ? 'max-h-[60vh] rounded-field' : 'max-h-full'}`;
  if (preview === 'image') return <img src={url} alt={label} onError={failed} className={fitted} data-kernel-shown="image" />;
  if (preview === 'video') return <video src={url} controls autoPlay={!isPiece} playsInline disablePictureInPicture controlsList="nodownload noremoteplayback" aria-label={label} onError={failed} className={fitted} data-kernel-shown="video" />;
  if (preview === 'audio') return <audio src={url} controls controlsList="nodownload noremoteplayback" aria-label={label} onError={failed} className="w-full max-w-lg" data-kernel-shown="audio" />;
  if (preview === 'text') return <PlainText blob={blob} />;
  if (!mayExport) return <KernelNoticeView glyph={KERNEL_GLYPHS.fileText} title={text.say('kernel.viewer.noPreview')} />;
  return (
    <KernelNoticeView glyph={KERNEL_GLYPHS.fileText} title={text.say('kernel.viewer.noPreview')} body={text.say('kernel.web.downloadNote')}>
      <a href={url} download={name} data-kernel-action="download" className="btn-press inline-flex items-center justify-center gap-2 rounded-field px-6 text-body font-bold focus-visible:outline-2 focus-visible:outline-offset-2" style={{ minHeight: 52, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)', border: '1px solid currentColor' }}>
        <GlyphSvg glyph={GLYPHS.downloadSimple} size={18} />
        {text.say('kernel.web.download')}
      </a>
    </KernelNoticeView>
  );
}

/** Un contenu qui ne vient pas : ce qui bloque, et de quoi le redemander. */
export function ContentProblem({ problem, onRetry }: { readonly problem: KernelProblem; readonly onRetry: () => void }) {
  const text = useKernelText();
  return (
    <KernelNoticeView glyph={GLYPHS.warningCircle} title={text.say('kernel.viewer.error')} body={problemText(text, problem)}>
      <ActionButton onClick={onRetry}>{text.say('kernel.retry')}</ActionButton>
    </KernelNoticeView>
  );
}

type FrameProps = {
  readonly entry: KernelEntry;
  readonly title: string;
  readonly actions?: ReactNode;
  /** Absent, on lit sans rien retirer : le (+) d'une conversation. */
  readonly onDelete?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly children: ReactNode;
};

/**
 * La visionneuse prend la place de l'accueil, sans dialogue : la sortie jouée d'une modale en garde une copie à l'écran, et un
 * contenu du Kernel doit disparaître à l'instant où il se verrouille.
 */
export function ViewerFrame({ entry, title, actions, onDelete, onClose, children }: FrameProps) {
  const text = useKernelText();
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  useBackDismiss(onClose, { escape: true });
  useEffect(() => ref.current?.focus(), []);
  return (
    <section ref={ref} tabIndex={-1} aria-labelledby={titleId} data-kernel-viewer className={`flex h-full flex-col ${QUIET_FOCUS}`}>
      <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: 64 }}>
        <HeaderButton glyph={GLYPHS.x} label={text.say('kernel.close')} onClick={onClose} data="close-viewer" />
        <h2 id={titleId} dir="auto" className="min-w-0 flex-1 truncate text-body font-semibold" style={INK}>
          {title}
        </h2>
        {actions}
        {onDelete === undefined ? null : <HeaderButton glyph={KERNEL_GLYPHS.trash} label={text.say(entry.kept === undefined ? 'kernel.delete' : 'kernel.takeOut')} onClick={onDelete} data="delete-shown" />}
      </header>
      {children}
      <KernelAddedWithoutCode row={entry.row} />
    </section>
  );
}

export function KernelViewer({ library, entry, onDelete, onClose }: { readonly library: KernelLibrary; readonly entry: KernelEntry; readonly onDelete: () => void; readonly onClose: () => void }) {
  const text = useKernelText();
  const { mimeType } = entry.manifest;
  const name = shownKernelName(entry.manifest, text);
  const [tries, setTries] = useState(0);
  const content = useContent(library, entry, tries);
  const blob = content.kind === 'ready' ? content.blob : null;
  const url = useBlobUrl(blob);
  const [isUnreadable, setIsUnreadable] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const mayExport = useMayExport();
  const preview = blob === null || isUnreadable ? null : previewOf(mimeType, blob);
  const download = (): void => {
    setIsAsking(false);
    if (url !== null) save(url, name);
  };
  const actions = !mayExport || preview === null || url === null ? null : <HeaderButton glyph={GLYPHS.downloadSimple} label={text.say('kernel.web.download')} onClick={() => setIsAsking(true)} data="download-shown" />;
  return (
    <ViewerFrame entry={entry} title={name} actions={actions} onDelete={onDelete} onClose={onClose}>
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden px-4 pb-4">
        {content.kind === 'loading' ? <MeeshyProgressRing progress={content.fraction} label={name} diameter={64} tint={{ solid: 'var(--color-ios-brand)' }} /> : null}
        {blob === null || url === null ? null : <Shown name={name} blob={blob} url={url} preview={preview} onUnreadable={() => setIsUnreadable(true)} />}
        {content.kind === 'failed' ? <ContentProblem problem={content.problem} onRetry={() => setTries((count) => count + 1)} /> : null}
      </div>
      {isAsking ? <ConfirmDialog name="kernel-download" title={text.say('kernel.web.download')} body={text.say('kernel.web.downloadNote')} cancelLabel={text.say('kernel.selection.cancel')} confirmLabel={text.say('kernel.web.download')} tone="default" onConfirm={download} onCancel={() => setIsAsking(false)} /> : null}
    </ViewerFrame>
  );
}
