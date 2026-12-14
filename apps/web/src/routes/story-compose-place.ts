import { clampPose } from '@/lib/stories/studio-pose';
import { studioMediaKindOf } from '@/lib/stories/story-document';
import {
  pageWithMediaDuration,
  pageWithSound,
  pageWithVisual,
  pageWithVisualAspectRatio,
  studioSoundFileOf,
  type StudioDoor,
  type StudioPage,
  type StudioUploadState,
} from '@/lib/stories/studio-page';
import { currentStudioPage, studioPlaceRefusal, withPage, withPlacedWhileAnimated, type StudioDraft } from '@/lib/stories/studio';
import { studioAddPlan } from '@/lib/stories/studio-add';
import { studioImportPlan } from '@/lib/stories/studio-import';
import type { StudioPlaceRefusalNotice } from '@/routes/story-compose-footer';
import { measureAspectRatio, measureDurationMs } from '@/routes/story-compose-measure';

const UPLOADING: StudioUploadState = { phase: 'uploading', progress: 0 };

function revokeIfLocal(url: string | undefined): void {
  if (url !== undefined && url.startsWith('blob:')) URL.revokeObjectURL(url);
}

/** Les TROIS aperçus locaux d'UNE page — fond, calque, son — révoqués
 * ensemble : une page qui quitte le brouillon (retrait, publication) ne
 * laisse aucun `blob:` derrière elle. */
export function revokePageMedia(page: StudioPage): void {
  revokeIfLocal(page.background?.previewUrl);
  revokeIfLocal(page.overlay?.previewUrl);
  revokeIfLocal(page.sound?.previewUrl);
}

/**
 * **POSER UN MÉDIA, OU EN IMPORTER PLUSIEURS** — sorti de `story-compose.tsx`
 * (#8533, budget de taille) : la porte d'un fichier, inchangée, et l'import
 * multiple de la porte du fond (`studioImportPlan`), qui ouvre une scène par
 * média en UN pas d'historique puis mesure et monte chacun sur SA page, par le
 * même chemin qu'un fichier seul. Et ce que le panneau « Ajouter » remet
 * (#23033), rangé par `studioAddPlan`.
 */
export function studioPlacer({
  latest,
  edit,
  setDraft,
  blobs,
  head,
  language,
  startUpload,
  retouching,
  refuse,
}: {
  readonly latest: { readonly current: StudioDraft };
  readonly edit: (change: (current: StudioDraft) => StudioDraft) => void;
  readonly setDraft: (change: (current: StudioDraft) => StudioDraft) => void;
  readonly blobs: { readonly current: Set<string> };
  /** La tête de lecture d'une scène animée — un calque y entre (lot 6). */
  readonly head: () => number;
  readonly language: string;
  readonly startUpload: (pageId: string, door: StudioDoor, file: File, previewUrl: string) => void;
  readonly retouching: boolean;
  readonly refuse: (notice: StudioPlaceRefusalNotice | null) => void;
}) {
  const localUrl = (file: File): string => {
    const url = URL.createObjectURL(file);
    blobs.current.add(url);
    return url;
  };

  /** Les mesures du fichier LOCAL et sa montée — un format que ce navigateur
   * ne sait pas décoder ne bloque ni l'aperçu ni la publication (§ 0, défaut 7).
   * Une retouche n'envoie RIEN (#8416). */
  const follow = (pageId: string, door: StudioDoor, file: File, previewUrl: string) => {
    if (door !== 'sound') {
      const mediaType = studioMediaKindOf(file.type);
      void measureAspectRatio(previewUrl, mediaType).then((aspectRatio) => {
        if (aspectRatio !== null) setDraft((current) => withPage(current, pageId, (p) => pageWithVisualAspectRatio(p, door, previewUrl, aspectRatio)));
      });
    }
    if (door === 'sound' || studioMediaKindOf(file.type) === 'video') {
      void measureDurationMs(previewUrl, door === 'sound' ? 'audio' : 'video').then((durationMs) => {
        if (durationMs !== null) setDraft((current) => withPage(current, pageId, (p) => pageWithMediaDuration(p, door, previewUrl, durationMs)));
      });
    }
    if (!retouching) startUpload(pageId, door, file, previewUrl);
  };

  const visualAsset = (file: File, previewUrl: string, pose = clampPose({ x: 0.5, y: 0.5, scale: 1, rotation: 0 })) => ({
    file,
    previewUrl,
    mediaType: studioMediaKindOf(file.type),
    upload: UPLOADING,
    caption: '',
    pose,
  });

  function place(door: StudioDoor, picked: File) {
    const file = door === 'sound' ? studioSoundFileOf(picked) : picked;
    const draft = latest.current;
    const refusal = studioPlaceRefusal(draft, door, file.type);
    if (refusal !== null) {
      refuse({ door, reason: refusal });
      return;
    }
    refuse(null);
    const pageId = draft.currentPage;
    const previewUrl = localUrl(file);
    if (door === 'sound') {
      edit((current) => withPage(current, pageId, (p) => pageWithSound(p, { file, previewUrl, upload: UPLOADING, plane: p.sound?.plane ?? 'background' })));
    } else {
      edit((current) => {
        const placed = withPage(current, pageId, (p) => pageWithVisual(p, door, visualAsset(file, previewUrl, p.overlay?.pose)));
        return door === 'overlay' ? withPlacedWhileAnimated(placed, 'overlay', head()) : placed;
      });
    }
    follow(pageId, door, file, previewUrl);
  }

  /** LA PORTE DU FOND accepte plusieurs fichiers (#8533) : un seul se pose
   * comme avant (il remplace le fond de la page courante) ; plusieurs
   * ouvrent autant de scènes. Rend la page de chaque fichier posé (#9126). */
  function importMedia(files: readonly File[]): readonly { readonly pageId: string; readonly file: File }[] {
    const [only] = files;
    if (files.length <= 1) {
      if (only !== undefined) place('visual', only);
      return only === undefined ? [] : [{ pageId: latest.current.currentPage, file: only }];
    }
    return importScenes(files);
  }

  /** Les médias rangés en scènes par `studioImportPlan`, même UN seul : une
   * page qui a déjà un fond n'est jamais écrasée, il ouvre la sienne. */
  function importScenes(files: readonly File[]): readonly { readonly pageId: string; readonly file: File }[] {
    const plan = studioImportPlan(latest.current, files, language);
    refuse(plan.refused === null ? null : { door: 'visual', reason: plan.refused.reason, count: plan.refused.count });
    if (plan.placements.length === 0) return [];
    const placed = plan.placements.map((placement) => ({ ...placement, previewUrl: localUrl(placement.file) }));
    edit(() => placed.reduce((draft, p) => withPage(draft, p.pageId, (page) => pageWithVisual(page, 'visual', visualAsset(p.file, p.previewUrl))), plan.draft));
    placed.forEach((p) => follow(p.pageId, 'visual', p.file, p.previewUrl));
    return plan.placements;
  }

  /** « AJOUTER » (#23033) — ce que le panneau remet se POSE, rien ne s'écrase
   * (`studioAddPlan`) : le calque et le son sur la scène COURANTE d'abord,
   * puis les scènes neuves, et le refus en dernier pour qu'il reste dit. */
  function add(files: readonly File[]) {
    const scene = currentStudioPage(latest.current);
    const plan = studioAddPlan({ background: scene.background !== null, overlay: scene.overlay !== null, takesSound: !retouching }, files);
    if (plan.overlay !== null) place('overlay', plan.overlay);
    if (plan.sound !== null) place('sound', plan.sound);
    if (plan.scenes.length > 0) importScenes(plan.scenes);
    if (plan.refused > 0) refuse({ door: 'visual', reason: 'door', count: plan.refused });
  }

  return { place, importMedia, add };
}
