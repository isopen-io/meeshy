/**
 * **RENDRE LA MAIN AU FIL PRINCIPAL** (#21151) — entre deux tranches d'un long
 * calcul (encoder un GIF, échantillonner une vidéo), pour que le navigateur
 * traite la frappe et peigne avant de reprendre.
 *
 * `scheduler.yield()` place la suite EN TÊTE de la file (Chromium, donc la
 * coque Android, et Firefox) ; Safari ne le connaît pas et garde le repli
 * `setTimeout(0)`, qui la remet en queue. Détection à l'appel, sans polyfill.
 */
type YieldingScheduler = { readonly yield?: () => Promise<unknown> };

export type YieldHost = {
  readonly scheduler?: YieldingScheduler;
  readonly setTimeout: (callback: () => void, ms: number) => unknown;
};

export function yieldToMain(host: YieldHost = globalThis): Promise<void> {
  const scheduler = host.scheduler;
  if (scheduler !== undefined && typeof scheduler.yield === 'function') {
    return scheduler.yield().then(() => undefined);
  }
  return new Promise<void>((resolve) => {
    host.setTimeout(resolve, 0);
  });
}
