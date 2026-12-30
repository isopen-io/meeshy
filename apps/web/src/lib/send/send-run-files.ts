import type { ApiResult } from '@/lib/api/http';
import type { SendMessageBody, SentMessageAck } from '@/lib/api/messages';

import type { SendPayload, SendStep } from './send-sheet-plan';
import type { SendRunSnapshot, SendSheetPorts } from './send-sheet-run';
import { StepFailed } from './send-step-failure';

type FilesStep = Extract<SendStep, { kind: 'send-files' }>;
type PublishStep = Extract<SendStep, { kind: 'publish-file' }>;
type Body = Pick<SendMessageBody, 'content' | 'attachmentIds' | 'copyAttachmentsFromMessageId'>;

const contentProp = (content: string | undefined): { readonly content?: string } => (content === undefined ? {} : { content });
export const uploadKeyOf = (indexes: readonly number[]): string => indexes.join(',');

/** Ce qu'il reste d'une étape quand des fichiers sont annulés : `null` si elle n'a plus rien à porter ; la légende d'un message vidé passe au suivant. */
export function stepWithout(steps: readonly SendStep[], at: number, isGone: (index: number) => boolean): SendStep | null {
  const step = steps[at];
  if (step === undefined || (step.kind === 'publish-file' && isGone(step.fileIndex))) return null;
  if (step.kind !== 'send-files') return step;
  if (step.indexes.every(isGone)) return null;
  const before = steps.slice(0, at).filter((earlier): earlier is FilesStep => earlier.kind === 'send-files');
  if (step.content !== undefined || !before.every((earlier) => earlier.indexes.every(isGone))) return step;
  return { ...step, ...contentProp(before.find((earlier) => earlier.content !== undefined)?.content) };
}

/**
 * LES FICHIERS D'UN ENVOI — ce qui est monté, ce qui est annulé (#26814). Un
 * téléversement sert à toutes les destinations : la première l'envoie, les
 * suivantes copient côté serveur.
 *
 * **Un fichier s'annule SEUL, tant qu'aucune destination ne l'a** : son signal
 * coupe ce qui part, les autres continuent. Passé son arrivée, `withdraw` refuse :
 * il est peut-être déjà lu ailleurs, et le geste mentirait.
 */
export function createRunFiles(params: {
  readonly payload: SendPayload;
  readonly ports: SendSheetPorts;
  readonly resume: SendRunSnapshot | undefined;
  readonly need: <T>(result: Promise<ApiResult<T>>) => Promise<T>;
  readonly onArrived: () => void;
}) {
  const { payload, ports, resume, need, onArrived } = params;
  const files = payload.kind === 'files' ? payload.files : [];
  const uploads = new Map(Object.entries(resume?.uploads ?? {}));
  const media = new Map(Object.entries(resume?.media ?? {}));
  const exits = files.map(() => new AbortController());
  resume?.withdrawn?.forEach((index) => exits[index]?.abort());
  let downloaded: Promise<readonly File[] | null> | null = null;

  const isGone = (index: number): boolean => exits[index]?.signal.aborted === true;
  const indexesWhere = (keep: (index: number) => boolean): readonly number[] => files.flatMap((_, index) => (keep(index) ? [index] : []));
  const arrived = (): readonly number[] => {
    const inMessages = [...uploads].flatMap(([key, upload]) => (upload.attachmentIds === null ? [] : key.split(',').map(Number)));
    const known = new Set([...inMessages, ...[...media.keys()].map(Number)]);
    return indexesWhere((index) => known.has(index) && !isGone(index));
  };

  const download = (from: Extract<SendPayload, { kind: 'media' }>): Promise<readonly File[] | null> => {
    downloaded ??= ports
      .fetchFile({ url: from.url, mime: from.mime, name: from.name })
      .catch(() => null)
      .then((file) => {
        if (file === null) downloaded = null;
        return file === null ? null : [file];
      });
    return downloaded;
  };
  const ensure = async (): Promise<readonly File[]> => {
    const all = payload.kind === 'media' ? await download(payload) : files;
    if (all === null) throw new StepFailed({ kind: 'download' });
    return all;
  };

  return {
    isGone,
    arrived,
    withdrawn: (): readonly number[] => indexesWhere(isGone),
    isEmptied: (): boolean => files.length > 0 && files.every((_, index) => isGone(index)),
    withdraw: (index: number): boolean => {
      if (exits[index] === undefined || isGone(index) || arrived().includes(index)) return false;
      exits[index].abort();
      return true;
    },
    snapshot: (): Pick<SendRunSnapshot, 'uploads' | 'media' | 'withdrawn'> => {
      const withdrawn = indexesWhere(isGone);
      return { uploads: Object.fromEntries(uploads), media: Object.fromEntries(media), ...(withdrawn.length === 0 ? {} : { withdrawn }) };
    },
    send: async (step: FilesStep, send: (body: Body) => Promise<SentMessageAck>): Promise<void> => {
      const all = await ensure();
      const picked = step.indexes.flatMap((index) => (all[index] === undefined ? [] : [all[index]]));
      if (picked.length !== step.indexes.length) throw new StepFailed({ kind: 'download' });
      const uploadKey = uploadKeyOf(step.indexes);
      const known = uploads.get(uploadKey);
      if (known !== undefined && known.firstMessageId !== null) {
        await send({ copyAttachmentsFromMessageId: known.firstMessageId, ...contentProp(step.content) });
        return;
      }
      const signals = step.indexes.flatMap((index) => (exits[index] === undefined ? [] : [exits[index].signal]));
      const attachmentIds = known?.attachmentIds ?? (await need(ports.uploadFiles(picked, signals))).attachmentIds;
      if (attachmentIds.length === 0) return;
      uploads.set(uploadKey, { attachmentIds, firstMessageId: null });
      onArrived();
      const sent = await send({ attachmentIds, ...contentProp(step.content) });
      uploads.set(uploadKey, { attachmentIds, firstMessageId: sent.id });
    },
    publish: async (step: PublishStep): Promise<void> => {
      const file = (await ensure())[step.fileIndex];
      if (file === undefined) throw new StepFailed({ kind: 'download' });
      const mediaKey = String(step.fileIndex);
      const known = media.get(mediaKey);
      const uploaded = known ?? (await ports.uploadMedia(file, exits[step.fileIndex]?.signal));
      if (isGone(step.fileIndex)) return;
      const ready = 'postMediaId' in uploaded ? uploaded : await need(Promise.resolve(uploaded));
      media.set(mediaKey, ready);
      if (known === undefined) onArrived();
      await need(ports.publishMedia({ format: step.format, media: ready, ...(step.caption === undefined ? {} : { caption: step.caption }) }));
    },
  };
}
