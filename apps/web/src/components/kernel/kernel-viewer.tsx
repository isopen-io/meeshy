import { useEffect, useId, useRef, useState } from 'react';

import { ConfirmDialog } from '@/components/confirm-dialog';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { GlyphSvg } from '@/components/glyph';
import { GLYPHS } from '@/components/glyphs';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import type { KernelEntry, KernelLibrary } from '@/lib/kernel/kernel-library';
import { ActionButton } from '@/routes/link-page-parts';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

import { KernelAddedWithoutCode } from './kernel-deposit-parts';
import { HeaderButton, INK, KernelNoticeView, problemText, QUIET_FOCUS, useBlobUrl, useKernelText } from './kernel-parts';

type Content = { readonly kind: 'loading'; readonly fraction: number } | { readonly kind: 'ready'; readonly blob: Blob } | { readonly kind: 'failed'; readonly problem: KernelProblem };

/** Au-delà, un texte se télécharge plutôt que de figer l'écran. */
const READABLE_TEXT = 512 * 1024;

/** Le clair d'un fichier, tenu tant que la visionneuse est là ; la fermer arrête sa lecture. */
function useContent(library: KernelLibrary, entry: KernelEntry, tries: number): Content {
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

const FITTED = 'max-h-full max-w-full object-contain';

type Preview = 'image' | 'video' | 'audio' | 'text';

/** Ce que l'app sait montrer d'un contenu ; le reste se télécharge. */
const previewOf = (mimeType: string, blob: Blob): Preview | null => {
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

type ShownProps = { readonly entry: KernelEntry; readonly blob: Blob; readonly url: string; readonly preview: Preview | null; readonly onUnreadable: () => void };

function Shown({ entry, blob, url, preview, onUnreadable: failed }: ShownProps) {
  const text = useKernelText();
  const { name } = entry.manifest;
  if (preview === 'image') return <img src={url} alt={name} onError={failed} className={FITTED} data-kernel-shown="image" />;
  if (preview === 'video') return <video src={url} controls autoPlay playsInline disablePictureInPicture controlsList="nodownload noremoteplayback" aria-label={name} onError={failed} className={FITTED} data-kernel-shown="video" />;
  if (preview === 'audio') return <audio src={url} controls controlsList="nodownload noremoteplayback" aria-label={name} onError={failed} className="w-full max-w-lg" data-kernel-shown="audio" />;
  if (preview === 'text') return <PlainText blob={blob} />;
  return (
    <KernelNoticeView glyph={KERNEL_GLYPHS.fileText} title={text.say('kernel.viewer.noPreview')} body={text.say('kernel.web.downloadNote')}>
      <a href={url} download={name} data-kernel-action="download" className="btn-press inline-flex items-center justify-center gap-2 rounded-field px-6 text-body font-bold focus-visible:outline-2 focus-visible:outline-offset-2" style={{ minHeight: 52, color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)', border: '1px solid currentColor' }}>
        <GlyphSvg glyph={GLYPHS.downloadSimple} size={18} />
        {text.say('kernel.web.download')}
      </a>
    </KernelNoticeView>
  );
}

/**
 * La visionneuse prend la place de l'accueil, sans dialogue : la sortie jouée d'une modale en garde une copie à l'écran, et un
 * contenu du Kernel doit disparaître à l'instant où il se verrouille.
 */
export function KernelViewer({ library, entry, onDelete, onClose }: { readonly library: KernelLibrary; readonly entry: KernelEntry; readonly onDelete: () => void; readonly onClose: () => void }) {
  const text = useKernelText();
  const ref = useRef<HTMLElement>(null);
  const titleId = useId();
  const [tries, setTries] = useState(0);
  const content = useContent(library, entry, tries);
  const blob = content.kind === 'ready' ? content.blob : null;
  const url = useBlobUrl(blob);
  const [isUnreadable, setIsUnreadable] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const preview = blob === null || isUnreadable ? null : previewOf(entry.manifest.mimeType, blob);
  const download = (): void => {
    setIsAsking(false);
    if (url !== null) save(url, entry.manifest.name);
  };
  useBackDismiss(onClose, { escape: true });
  useEffect(() => ref.current?.focus(), []);
  return (
    <section ref={ref} tabIndex={-1} aria-labelledby={titleId} data-kernel-viewer className={`flex h-full flex-col ${QUIET_FOCUS}`}>
      <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: 64 }}>
        <HeaderButton glyph={GLYPHS.x} label={text.say('kernel.close')} onClick={onClose} data="close-viewer" />
        <h2 id={titleId} dir="auto" className="min-w-0 flex-1 truncate text-body font-semibold" style={INK}>
          {entry.manifest.name}
        </h2>
        {preview === null || url === null ? null : <HeaderButton glyph={GLYPHS.downloadSimple} label={text.say('kernel.web.download')} onClick={() => setIsAsking(true)} data="download-shown" />}
        <HeaderButton glyph={KERNEL_GLYPHS.trash} label={text.say('kernel.delete')} onClick={onDelete} data="delete-shown" />
      </header>
      <div className="grid min-h-0 flex-1 place-items-center overflow-hidden px-4 pb-4">
        {content.kind === 'loading' ? <MeeshyProgressRing progress={content.fraction} label={entry.manifest.name} diameter={64} tint={{ solid: 'var(--color-ios-brand)' }} /> : null}
        {blob === null || url === null ? null : <Shown entry={entry} blob={blob} url={url} preview={preview} onUnreadable={() => setIsUnreadable(true)} />}
        {content.kind === 'failed' ? (
          <KernelNoticeView glyph={GLYPHS.warningCircle} title={text.say('kernel.viewer.error')} body={problemText(text, content.problem)}>
            <ActionButton onClick={() => setTries((count) => count + 1)}>{text.say('kernel.retry')}</ActionButton>
          </KernelNoticeView>
        ) : null}
      </div>
      <KernelAddedWithoutCode row={entry.row} />
      {isAsking ? <ConfirmDialog name="kernel-download" title={text.say('kernel.web.download')} body={text.say('kernel.web.downloadNote')} cancelLabel={text.say('kernel.selection.cancel')} confirmLabel={text.say('kernel.web.download')} tone="default" onConfirm={download} onCancel={() => setIsAsking(false)} /> : null}
    </section>
  );
}
