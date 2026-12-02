import type { StudioDraft } from './studio';
import { pageWithSoundUpload, pageWithVisualUpload, type StudioDoor, type StudioPage, type StudioUploadState } from './studio-page';

/** Un média à renvoyer : son emplacement et le fichier que l'appareil garde. */
export type StudioResend = { readonly pageId: string; readonly door: StudioDoor; readonly file: File; readonly previewUrl: string };

/** Le brouillon après le balayage, ce qui remonte, et combien de médias sont à reposer. */
export type StudioSweep = { readonly draft: StudioDraft; readonly resend: readonly StudioResend[]; readonly repose: number };

const DOORS: readonly StudioDoor[] = ['visual', 'overlay', 'sound'];

const RESTARTED: StudioUploadState = { phase: 'uploading', progress: 0 };
const TO_REPOSE: StudioUploadState = { phase: 'failed', reasonKey: 'story.studio.failure.mediaExpired' };

const assetOf = (page: StudioPage, door: StudioDoor) => (door === 'sound' ? page.sound : door === 'visual' ? page.background : page.overlay);

const withUpload = (page: StudioPage, door: StudioDoor, upload: StudioUploadState): StudioPage =>
  door === 'sound' ? pageWithSoundUpload(page, upload) : pageWithVisualUpload(page, door, upload);

/**
 * **UN MÉDIA BALAYÉ PAR LA PASSERELLE** (#13422) — un média pré-téléversé que
 * rien n'a rattaché est retiré du serveur après 24 h, et `POST /posts` refuse
 * alors la publication en le nommant (`400 MEDIA_NOT_CLAIMED`, `mediaIds`).
 * Chaque média du brouillon que ce refus nomme :
 *  - REMONTE si l'appareil garde son fichier (`studio-outbox.<compte>.files`,
 *    rendu au brouillon par `draftWithOutbox`) — sa montée repart de zéro ;
 *  - est « à reposer » sinon : la montée échoue en le disant, le brouillon et
 *    tout le reste demeurent, l'auteur repose ce seul média.
 * Un refus qui ne nomme aucun média du brouillon le rend inchangé.
 */
export function studioSweep(draft: StudioDraft, mediaIds: readonly string[]): StudioSweep {
  const swept = new Set(mediaIds);
  const hits = draft.pages.flatMap((page) =>
    DOORS.flatMap((door) => {
      const asset = assetOf(page, door);
      return asset !== null && asset.upload.phase === 'ready' && swept.has(asset.upload.postMediaId) ? [{ pageId: page.id, door, asset }] : [];
    }),
  );
  if (hits.length === 0) return { draft, resend: [], repose: 0 };
  const resend = hits.flatMap(({ pageId, door, asset }): StudioResend[] =>
    asset.file === undefined ? [] : [{ pageId, door, file: asset.file, previewUrl: asset.previewUrl }],
  );
  const pages = draft.pages.map((page) =>
    hits
      .filter((hit) => hit.pageId === page.id)
      .reduce((current, hit) => withUpload(current, hit.door, hit.asset.file === undefined ? TO_REPOSE : RESTARTED), page),
  );
  return { draft: { ...draft, pages }, resend, repose: hits.length - resend.length };
}
