import { boundedQueue } from '@/lib/bounded-queue';
import { appelNatifMethode, type CoqueNative } from '@/lib/native-shell';
import { arrivingFile, type ArrivingFile } from '@/lib/send/arriving-file';

import type { IncomingShare } from './incoming-share';

/**
 * LE PARTAGE REÇU PAR LA COQUE ANDROID (#8884) — l'autre porte d'entrée, celle
 * de l'intent `SEND` / `SEND_MULTIPLE` (`AndroidManifest.xml`). Le pont
 * `MeeshyShareIntent` (`MeeshyShareIntentPlugin.java`) copie les contenus
 * partagés en fichiers temporaires de la coque — une WebView ne lit pas les
 * `content://` d'une autre application — et les décrit. Ce module lit ces
 * fichiers par l'adresse locale de la WebView (la même que `@capacitor/camera`
 * remet en `webPath`), les rend en `File`, puis relâche les temporaires.
 *
 * Les moitiés du pont — `consume` (prend un partage, une seule fois) et
 * `release` (efface SES temporaires, jamais ceux d'un autre) — sont séparées :
 * les `File` sont en mémoire avant que le natif ne supprime quoi que ce soit.
 *
 * **LES TUILES D'ABORD (#26812).** `announce` nomme les fichiers AVANT leur
 * copie, et `sharePiece` dit chacun dès qu'il est copié : la feuille s'ouvre sur
 * leurs noms et chacun prend sa place à son arrivée. Un fichier annoncé qui
 * n'arrive pas est rendu parmi les perdus. Une coque sans `announce` annonce ce
 * que `consume` décrit.
 */
export const PONT_PARTAGE = 'MeeshyShareIntent';
const EVENEMENT = 'shareReceived';
const PIECE_COPIEE = 'sharePiece';
/** Un partage va jusqu'à cent fichiers : les lire tous ensemble remplirait la mémoire de la WebView. */
const READS_AT_ONCE = 3;

export type NativeSharedFile = {
  readonly path: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  /** Sa place dans l'annonce ; absente d'une coque qui n'annonce pas. */
  readonly rank?: number;
};

type AnnouncedFile = Omit<NativeSharedFile, 'path'>;

type Received<F> = { readonly files: readonly F[]; readonly text: string; readonly subject: string };

export type NativeShare = Received<NativeSharedFile>;

type CoqueWithFiles = CoqueNative & { readonly convertFileSrc?: (path: string) => string };

const asRecord = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const stringOr = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);

const announcedFileOf = (value: unknown): AnnouncedFile | null => {
  const record = asRecord(value);
  if (record === null || typeof record['name'] !== 'string') return null;
  const { size, rank } = record;
  return {
    name: record['name'],
    mimeType: stringOr(record['mimeType'], ''),
    size: typeof size === 'number' && Number.isFinite(size) ? size : 0,
    ...(typeof rank === 'number' ? { rank } : {}),
  };
};

const sharedFileOf = (value: unknown): NativeSharedFile | null => {
  const path = asRecord(value)?.['path'];
  const announced = announcedFileOf(value);
  return announced === null || typeof path !== 'string' ? null : { path, ...announced };
};

function parseReceived<F>(raw: unknown, fileOf: (value: unknown) => F | null): Received<F> | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const files = (Array.isArray(record['files']) ? record['files'] : []).map(fileOf).filter((file): file is F => file !== null);
  const text = stringOr(record['text'], '');
  const subject = stringOr(record['subject'], '');
  return files.length === 0 && text === '' && subject === '' ? null : { files, text, subject };
}

/** Ce que le pont remet, validé : le natif est une frontière, pas une garantie. */
export const parseNativeShare = (raw: unknown): NativeShare | null => parseReceived(raw, sharedFileOf);

const localUrlOf = (coque: CoqueWithFiles, origin: string, path: string): string =>
  typeof coque.convertFileSrc === 'function' ? coque.convertFileSrc(path) : `${origin}/_capacitor_file_${path}`;

async function fileOf(file: NativeSharedFile, url: string, fetchImpl: typeof fetch): Promise<File | null> {
  try {
    const response = await fetchImpl(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    return blob.size === 0 ? null : new File([blob], file.name, { type: file.mimeType === '' ? blob.type : file.mimeType });
  } catch {
    return null;
  }
}

type Intake = {
  readonly entries: readonly ArrivingFile[];
  /** Lit un fichier copié et le remet à sa place ; le même, dit deux fois, ne se lit qu'une. */
  readonly take: (file: NativeSharedFile, place: number) => void;
  /** Tout ce qui a été dit copié est lu ; le reste est perdu. */
  readonly end: () => Promise<Pick<IncomingShare, 'files' | 'lost'>>;
};

function openIntake(announced: readonly AnnouncedFile[], read: (file: NativeSharedFile) => Promise<File | null>): Intake {
  const run = boundedQueue(READS_AT_ONCE);
  const slots = announced.map((file, index) => ({ place: file.rank ?? index, ...arrivingFile({ name: file.name, type: file.mimeType, size: file.size }) }));
  const reads = new Map<number, Promise<void>>();
  return {
    entries: slots.map(({ entry }) => entry),
    take: (file, place) => {
      const slot = slots.find((candidate) => candidate.place === place);
      if (slot === undefined || reads.has(place)) return;
      reads.set(place, run(() => read(file)).then(slot.settle));
    },
    end: async () => {
      await Promise.all(reads.values());
      slots.forEach(({ settle }) => settle(null));
      const landed = await Promise.all(slots.map(({ entry }) => entry.arriving));
      const lost = slots.flatMap(({ entry }, index) => (landed[index] === null ? [entry.name] : []));
      return { files: landed.filter((file): file is File => file !== null), ...(lost.length === 0 ? {} : { lost }) };
    },
  };
}

/** Suit les fichiers que la coque dit copiés, pour CE partage ; rend l'arrêt. */
function followPieces(coque: CoqueNative, batch: unknown, take: Intake['take']): () => void {
  const subscription = coque.addListener?.(PONT_PARTAGE, PIECE_COPIEE, (data) => {
    const record = asRecord(data);
    const file = sharedFileOf(record?.['file']);
    if (file?.rank !== undefined && record?.['batch'] === batch) take(file, file.rank);
  });
  return () => void subscription?.remove().catch(() => undefined);
}

/**
 * Prend le partage en attente côté coque. `onAnnounced` le remet dès que ses
 * fichiers sont nommés ; la promesse se résout quand ils sont tous lus. `null` :
 * rien à recevoir, hors coque, coque construite avant le pont, ou pont en échec —
 * jamais une exception, l'application démarre.
 */
export async function readNativeShare(params: {
  readonly coque: CoqueNative | undefined;
  readonly fetchImpl?: typeof fetch;
  readonly origin?: string;
  readonly onAnnounced?: (share: IncomingShare) => void;
}): Promise<IncomingShare | null> {
  const consume = appelNatifMethode(params.coque, PONT_PARTAGE, 'consume');
  if (params.coque === undefined || consume === null) return null;
  const announce = appelNatifMethode(params.coque, PONT_PARTAGE, 'announce');
  const release = appelNatifMethode(params.coque, PONT_PARTAGE, 'release');
  const coque: CoqueWithFiles = params.coque;
  const fetchImpl = params.fetchImpl ?? fetch;
  const origin = params.origin ?? globalThis.location?.origin ?? '';
  const read = (file: NativeSharedFile): Promise<File | null> => fileOf(file, localUrlOf(coque, origin, file.path), fetchImpl);
  const shareOf = ({ text, subject }: Received<unknown>, taken: Pick<IncomingShare, 'files' | 'lost'>): IncomingShare => ({ ...taken, text, title: subject, url: '' });
  const open = (received: Received<AnnouncedFile>): Intake => {
    const intake = openIntake(received.files, read);
    if (intake.entries.length > 0) params.onAnnounced?.(shareOf(received, { files: intake.entries }));
    return intake;
  };

  const description = await announce?.({}).catch(() => undefined);
  const announced = parseReceived(description, announcedFileOf);
  const early = announced === null ? null : open(announced);
  const batch = asRecord(description)?.['batch'];
  const unfollow = early === null ? undefined : followPieces(coque, batch, early.take);
  /* Le lot ANNONCÉ, pas un autre : un partage arrivé entre-temps garde ses fichiers pour son propre réveil (#26814). */
  const named = batch === undefined ? {} : { batch };
  const native = parseNativeShare(await consume(named).catch(() => undefined));
  unfollow?.();
  const received = announced ?? native;
  if (received === null) return null;

  const intake = early ?? open(received);
  native?.files.forEach((file, index) => intake.take(file, file.rank ?? index));
  const taken = await intake.end();
  if (received.files.length > 0) void release?.(named).catch(() => undefined);
  if (announced === null && taken.files.length === 0 && received.text === '' && received.subject === '') return null;
  return shareOf(received, taken);
}

/** S'abonne au réveil du pont ; `false` hors coque ou coque sans le pont. */
export function listenNativeShares(coque: CoqueNative | undefined, onShare: () => void): boolean {
  const declare = coque?.PluginHeaders?.some((header) => header.name === PONT_PARTAGE) === true;
  const addListener = coque?.addListener;
  if (!declare || typeof addListener !== 'function') return false;
  addListener(PONT_PARTAGE, EVENEMENT, () => onShare());
  return true;
}
