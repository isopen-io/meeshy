import type { SendPayload } from './send-sheet-plan';

/** Ce qu'on sait d'un fichier avant d'en lire un octet. */
export type FileFacts = { readonly name: string; readonly type: string; readonly size: number };

/** UN FICHIER ANNONCÉ (#26812) — une autre application le partage, ses octets arrivent encore ; `null` : ils ne viendront pas. */
export type ArrivingFile = FileFacts & { readonly arriving: Promise<File | null> };

export type ShownFile = File | ArrivingFile;

/** Ce que la feuille MONTRE : ce qui part, dont des fichiers qui arrivent encore. */
export type ShownPayload = Exclude<SendPayload, { readonly kind: 'files' }> | { readonly kind: 'files'; readonly files: readonly ShownFile[] };

export const isArriving = (file: ShownFile): file is ArrivingFile => 'arriving' in file;

const isHere = (file: ShownFile): file is File => !isArriving(file);

/** Le fichier annoncé, et le geste qui lui remet ses octets. */
export function arrivingFile(facts: FileFacts): { readonly entry: ArrivingFile; readonly settle: (file: File | null) => void } {
  let settle: (file: File | null) => void = () => undefined;
  const arriving = new Promise<File | null>((resolve) => (settle = resolve));
  return { entry: { ...facts, arriving }, settle };
}

/** Ce qui peut PARTIR : `null` tant qu'un fichier gardé n'est pas lu, ou qu'il n'en reste aucun. */
export function readyPayloadOf(payload: ShownPayload): SendPayload | null {
  if (payload.kind !== 'files') return payload;
  const files = payload.files.filter(isHere);
  return files.length === 0 || files.length < payload.files.length ? null : { kind: 'files', files };
}
