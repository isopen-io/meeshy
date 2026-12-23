/**
 * **L'ÉTAGE D'APPEL SE CHARGE À LA CONNEXION DU SOCKET** (#25590) — la couche
 * d'appel de la coquille ne porte plus son étage (le `<dialog>`, sa
 * présentation, les écrans qu'il accueille) : c'est un chunk à part. Pour
 * qu'un appel entrant s'affiche au premier rendu, la coquille s'annonce ici
 * (`setCallStageWarm`) et le pont d'appel la réveille dès qu'une socket peut
 * porter un appel (`bridgeCallEvents`). Même inversion que `setCallEngineWake` :
 * le pont ne connaît pas la coquille.
 */
let warm: (() => Promise<unknown>) | null = null;

export function setCallStageWarm(next: (() => Promise<unknown>) | null): void {
  warm = next;
}

export function warmCallStage(): Promise<unknown> {
  return warm === null ? Promise.resolve() : warm().catch(() => undefined);
}
