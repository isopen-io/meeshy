/**
 * UNE FILE PAR CLÉ : les tâches d'une même clé s'exécutent dans l'ordre où
 * elles ont été MISES dans la file, jamais dans l'ordre où elles finissent.
 *
 * ─── Pourquoi une unité, et pas une cinquième copie ──────────────────────────
 *
 * L'idiome — « la précédente, puis la mienne ; la carte se vide d'elle-même » —
 * était écrit QUATRE fois dans `socketio/` au moment de cette extraction
 * (`ConversationViewingHandler.inOrder`, `AfterReadDepartureTracker.inOrder`,
 * `serializePerCall` dans `call-invite-events.ts`, la chaîne par compte
 * d'`emitWithSeq`). Un cinquième site allait l'écrire, et c'est le seuil que
 * `undoable-socket-budget.ts` a fixé pour cette famille de mécanisme (#23405).
 *
 * **Ce qui ne déménage PAS ici est délibéré** : la POLITIQUE D'ERREUR de chaque
 * site reste chez lui. Les deux appelants de `socketio/` divergent — l'un
 * laisse l'échec remonter à l'émetteur du verbe, l'autre le remet à son
 * `onError` — et c'est une décision de leur domaine, pas de la file. La file ne
 * garantit qu'une chose, et c'est celle dont les quatre copies avaient besoin :
 * **un échec n'empoisonne jamais la file** (voir `settled` ci-dessous).
 *
 * ─── LA PROPRIÉTÉ MÉCANIQUE, qui décide de la forme de la CLÉ ───────────────
 *
 * Une file ne préserve l'ordre d'ARRIVÉE que si l'on y entre **avant le premier
 * `await`**. Une clé qui se calcule par une lecture asynchrone (normaliser un
 * identifiant de conversation, résoudre une appartenance) ne peut donc PAS
 * servir de clé : deux tâches arrivées dans l'ordre entreraient dans la file
 * dans l'ordre où leurs clés se résolvent, c'est-à-dire dans un ordre qui n'est
 * plus le leur. **La clé doit être calculable synchronément** — un `socket.id`,
 * un `callId`, un identifiant de compte.
 *
 * C'est pourquoi `inOrder` n'est PAS `async` et n'attend rien avant de poser sa
 * tâche : tout `await` ajouté au-dessus du `set` retirerait la garantie que ce
 * fichier existe pour rendre.
 *
 * ─── Ce que la file ne fait pas ──────────────────────────────────────────────
 *
 * Elle n'est ni un verrou inter-nœuds (elle vit dans CE processus), ni une
 * borne de débit (elle sérialise, elle ne refuse pas), ni une garantie de
 * progression (une tâche qui ne rend jamais la main tient sa clé — c'est la
 * contrepartie assumée d'une file qui ne dépose aucun délai).
 */
export class SerialQueue {
  private readonly queues = new Map<string, Promise<unknown>>();

  /**
   * Enfile `task` derrière ce qui attend déjà sur `key`, et rend la promesse de
   * `task` — jamais celle de la file : un appelant doit pouvoir observer SON
   * échec, et rien de ce qui le suit dans la file ne le concerne.
   */
  inOrder<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    const run = previous.then(task);
    // La file avance sur `settled`, qui absorbe les DEUX issues : sans cela, la
    // première tâche qui lève laisserait une promesse rejetée comme maillon, et
    // toutes les suivantes échoueraient sans avoir été exécutées. C'est aussi ce
    // qui garde la carte bornée — l'entrée se retire quand plus rien ne l'a
    // remplacée, et la comparaison porte sur l'IDENTITÉ du maillon, jamais sur
    // sa présence : une tâche plus récente a déjà réécrit l'entrée.
    const settled: Promise<void> = run.then(
      () => this.forget(key, settled),
      () => this.forget(key, settled)
    );
    this.queues.set(key, settled);
    return run;
  }

  /** Ce que la file retient encore — pour les témoins, jamais pour décider. */
  pendingKeys(): readonly string[] {
    return [...this.queues.keys()];
  }

  private forget(key: string, settled: Promise<unknown>): void {
    if (this.queues.get(key) === settled) this.queues.delete(key);
  }
}
