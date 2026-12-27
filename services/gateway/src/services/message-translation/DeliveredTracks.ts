import type { AttachmentTranslations, TranscriptionSegment } from '@meeshy/shared/types/attachment-audio';

type TrackEntry = AttachmentTranslations[string];
type AttachmentTask = { readonly taskId: string; readonly attachmentId: string };

/** Une langue d'un vocal, envoyée par le traducteur dès qu'elle est prête. */
export type TranslatedAudioEvent = AttachmentTask & {
  readonly messageId: string;
  readonly language: string;
  readonly translatedAudio: {
    readonly targetLanguage: string;
    readonly translatedText: string;
    readonly audioUrl: string | null; // #19648 — null sans piste (TTS en échec)
    readonly audioPath: string;
    readonly durationMs: number;
    readonly voiceCloned: boolean;
    readonly voiceQuality: number;
    readonly audioMimeType: string;
    readonly segments?: TranscriptionSegment[];
    readonly _audioBinary?: Buffer | null;
    readonly audioDataBase64?: string;
    readonly textOnly?: boolean; // #16340 — TTS en échec : texte traduit seul, aucune piste
  };
};

/** Une piste écrite, inscrite et annoncée ; `announcedAs` nomme l'événement qui l'a dite. */
export type Delivery = { readonly entry: TrackEntry; readonly announcedAs: string };
type Task = { readonly at: number; readonly languages: Map<string, Promise<Delivery | null>> };

const TASK_TTL_MS = 60 * 60_000;
const keyOf = ({ taskId, attachmentId }: AttachmentTask): string => `${taskId}:${attachmentId}`;
const time = (value: Date | string | undefined): number => (value ? new Date(value).getTime() : 0);

/**
 * Le traducteur envoie chaque langue d'un vocal dès qu'elle est prête, puis toutes
 * ensemble dans son résultat final. Ce qu'une tâche a déjà livré n'est pas récrit (#26467).
 */
export class DeliveredTracks {
  private readonly tasks = new Map<string, Task>();

  /** `delivery` rend `null` quand aucune piste n'a été écrite : le résultat final s'en chargera. */
  track(event: AttachmentTask & { readonly language: string }, delivery: Promise<Delivery | null>): void {
    const now = Date.now();
    for (const [id, { at }] of this.tasks) {
      if (now - at < TASK_TTL_MS) break;
      this.tasks.delete(id);
    }
    const task = this.tasks.get(keyOf(event)) ?? { at: now, languages: new Map() };
    task.languages.set(event.language, delivery);
    this.tasks.set(keyOf(event), task);
  }

  /** Attend les livraisons en cours de la tâche, les rend et les oublie. */
  async take(task: AttachmentTask): Promise<ReadonlyMap<string, Delivery>> {
    const languages = this.tasks.get(keyOf(task))?.languages ?? new Map<string, Promise<Delivery | null>>();
    this.tasks.delete(keyOf(task));
    const settled = await Promise.all([...languages].map(async ([language, delivery]) => [language, await delivery] as const));
    return new Map(settled.filter((pair): pair is readonly [string, Delivery] => pair[1] !== null));
  }
}

/** Le résultat final n'apporte que le modèle de voix ; une version plus récente de la langue reste telle quelle. */
export function withVoiceModel(delivered: TrackEntry, current: TrackEntry | undefined, voiceModelId: string | undefined): TrackEntry {
  if (!current) return { ...delivered, voiceModelId };
  return time(current.updatedAt) === time(delivered.updatedAt) ? { ...current, voiceModelId } : current;
}
