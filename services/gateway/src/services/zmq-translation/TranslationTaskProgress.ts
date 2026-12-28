/**
 * Ce que la passerelle sait d'une traduction texte que le translator n'a pas
 * encore rendue (#26284) : depuis quand il dit la tenir, et combien de fois
 * chaque langue a échoué.
 *
 * Une entrée ne naît que sur une réponse du translator et meurt avec la
 * requête : un translator plus ancien, muet, n'en crée aucune.
 */

/** Essais d'une langue, le premier compris, avant d'annoncer son échec. */
export const MAX_LANGUAGE_ATTEMPTS = 3;

/** Au-delà, une tâche « toujours en cours » est abandonnée comme une tâche muette. */
export const MAX_IN_PROGRESS_MS = 30 * 60_000;

type TaskProgress = { readonly heldSince: number | null; readonly failures: ReadonlyMap<string, number> };

const UNKNOWN: TaskProgress = { heldSince: null, failures: new Map() };

export class TranslationTaskProgress {
  private readonly tasks = new Map<string, TaskProgress>();

  get size(): number {
    return this.tasks.size;
  }

  /** Le translator tient encore la tâche. Rend faux une fois le plafond passé. */
  noteInProgress(taskId: string, now: number): boolean {
    const progress = this.tasks.get(taskId) ?? UNKNOWN;
    const heldSince = progress.heldSince ?? now;
    this.tasks.set(taskId, { ...progress, heldSince });
    return now - heldSince < MAX_IN_PROGRESS_MS;
  }

  /** Une langue a échoué. Rend vrai s'il lui reste un essai. */
  noteFailure(taskId: string, language: string): boolean {
    const progress = this.tasks.get(taskId) ?? UNKNOWN;
    const failed = (progress.failures.get(language) ?? 0) + 1;
    this.tasks.set(taskId, { ...progress, failures: new Map([...progress.failures, [language, failed]]) });
    return failed < MAX_LANGUAGE_ATTEMPTS;
  }

  forget(taskId: string): void {
    this.tasks.delete(taskId);
  }

  clear(): void {
    this.tasks.clear();
  }
}
