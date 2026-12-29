import { entityImageRenderSize } from '@/lib/profile/entity-image-format';

import { isStudioPageEmpty, studioPageVideo, type StudioPage } from './studio-page';
import type { StudioRetouch } from '@/routes/use-studio-retouch';

/** **CE QUE « TERMINÉ » REND** (#9123, #9124 — miroir
 * `ComposerReturnMedia.action`), chargé au toucher, hors du chunk du studio : une
 * pièce que l'hôte n'a pas encore (la prise de la caméra) repart TELLE QUELLE
 * si l'auteur n'y a pas touché ; une VIDÉO en attente intacte reste en place
 * (#9124) ; un studio vide n'a rien à rendre ; sinon la scène se rend — en
 * vidéo dès qu'elle en porte une, en image sinon. */
export type StudioRetouchReturn = 'render-image' | 'render-video' | 'return-original' | 'cancel';

export function studioRetouchReturn({
  capturing,
  page,
  original,
}: {
  readonly capturing: boolean;
  readonly page: StudioPage;
  /** Le fichier d'ORIGINE : la prise (caméra) ou la pièce retouchée. */
  readonly original: File | null;
}): StudioRetouchReturn {
  const untouched = original !== null && capturedPageUntouched(page, original);
  const hasVideo = studioPageVideo(page) !== null;
  if (capturing && untouched) return 'return-original';
  if (capturing && isStudioPageEmpty(page)) return 'cancel';
  if (!capturing && untouched && hasVideo) return 'cancel';
  return hasVideo ? 'render-video' : 'render-image';
}

function capturedPageUntouched(page: StudioPage, taken: File): boolean {
  const background = page.background;
  return (
    background !== null &&
    background.file === taken &&
    background.frame === undefined &&
    background.filter === undefined &&
    background.trim === undefined &&
    background.muted === undefined &&
    background.crop === undefined &&
    background.rotation === undefined &&
    page.overlay === null &&
    page.sound === null &&
    page.duration === undefined &&
    page.opening === undefined &&
    page.closing === undefined &&
    page.texts.every((layer) => layer.text.trim() === '')
  );
}


export async function renderedImage(retouch: StudioRetouch, page: StudioPage, original: File | null): Promise<File | null> {
  const { renderStudioRetouch, browserRetouchDeps, retouchedFileName } = await import('@/lib/stories/studio-retouch');
  const blob = await renderStudioRetouch(page, retouch.render ?? browserRetouchDeps, retouch.format === undefined ? {} : { size: entityImageRenderSize(retouch.format) });
  return blob === null ? null : new File([blob], retouchedFileName(original?.name ?? 'photo.jpg'), { type: 'image/jpeg' });
}

export async function renderedVideo(retouch: StudioRetouch, page: StudioPage, original: File | null, onProgress?: (fraction: number) => void): Promise<File | null> {
  const { renderStudioRetouchVideo, browserRetouchVideoDeps, retouchedVideoFileName } = await import('@/lib/stories/studio-retouch-video');
  const rendered = await renderStudioRetouchVideo(page, retouch.renderVideo ?? browserRetouchVideoDeps, onProgress);
  if (rendered === null) return null;
  return new File([rendered.blob], retouchedVideoFileName(original?.name ?? 'video', rendered.mimeType), { type: rendered.mimeType });
}

/** **TOUTES LES PIÈCES DU MESSAGE EN SCÈNES** (#9126, miroir
 * `ComposerRetouchSeries.retouchedScenes`) — la pièce posée sur chaque page, et
 * ce que « Terminé » en rend : rien pour une scène intacte (sa pièce reste telle
 * quelle, sans ré-encodage, #9131), sinon son rendu, en vidéo dès qu'elle en
 * porte une. */
export type StudioSeededPiece = { readonly index: number; readonly pageId: string; readonly original: File };
export type StudioRetouchedScene = StudioSeededPiece & { readonly render: 'render-image' | 'render-video' };

export function studioRetouchSeriesReturn(pages: readonly StudioPage[], seeded: readonly StudioSeededPiece[]): readonly StudioRetouchedScene[] {
  return seeded.flatMap((piece) => {
    const page = pages.find((candidate) => candidate.id === piece.pageId);
    if (page === undefined || capturedPageUntouched(page, piece.original)) return [];
    return [{ ...piece, render: studioPageVideo(page) !== null ? ('render-video' as const) : ('render-image' as const) }];
  });
}
