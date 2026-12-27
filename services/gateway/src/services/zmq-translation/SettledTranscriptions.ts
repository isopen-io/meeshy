/**
 * Transcriptions déjà livrées, par taskId → date de livraison.
 *
 * Incident prod 2026-08-04 : Whisper a mis 42 s sur une note vocale de 19 s
 * alors que le timeout par tentative était de 30 s. Le gateway a re-poussé le
 * MÊME taskId ; la première passe a réussi et diffusé `transcription:ready`,
 * puis la seconde a échoué sur le fichier temporaire que la première venait
 * de nettoyer et a diffusé `audio:transcription-failed` 140 ms plus tard —
 * effaçant une transcription parfaitement valide côté client.
 *
 * Garde volontairement limitée à la transcription : côté audio, une erreur
 * publiée APRÈS un résultat vide est au contraire le signal légitime que
 * toutes les langues ont échoué (cf. `_report_total_translation_failure`
 * côté translator) — l'y appliquer rétablirait l'échec silencieux.
 */

// Quelques minutes suffisent : au-delà, plus aucune réponse n'est attendue.
const SETTLED_TRANSCRIPTION_TTL_MS = 10 * 60_000;
// Borne dure : la map absorbe des doublons, elle n'archive pas.
const SETTLED_TRANSCRIPTION_MAX = 1_000;

export class SettledTranscriptions {
  private readonly settled = new Map<string, number>();

  /** Mémorise une livraison ; purge à l'écriture, par âge puis par taille. */
  mark(taskId: string): void {
    if (!taskId) return;

    const now = Date.now();
    this.settled.delete(taskId);
    for (const [id, settledAt] of this.settled) {
      if (now - settledAt <= SETTLED_TRANSCRIPTION_TTL_MS) break;
      this.settled.delete(id);
    }

    this.settled.set(taskId, now);

    while (this.settled.size > SETTLED_TRANSCRIPTION_MAX) {
      const oldest = this.settled.keys().next().value;
      if (oldest === undefined) break;
      this.settled.delete(oldest);
    }
  }

  /** Une transcription a-t-elle déjà été livrée pour ce taskId ? */
  has(taskId: string): boolean {
    if (!taskId) return false;
    const settledAt = this.settled.get(taskId);
    if (settledAt === undefined) return false;
    if (Date.now() - settledAt > SETTLED_TRANSCRIPTION_TTL_MS) {
      this.settled.delete(taskId);
      return false;
    }
    return true;
  }
}
