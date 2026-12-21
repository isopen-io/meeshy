/**
 * **LA SOCKET DE DÉMONSTRATION EST DÉJÀ OUVERTE QUAND LE TÉMOIN COMMENCE** (#25373).
 *
 * Sous la source `fixtures`, importer `@/lib/api/realtime` OUVRE la connexion de démonstration
 * (`syncConnection`, effet de module) après un `import()` différé. Sa première authentification
 * rattrape le cache : elle INVALIDE les familles (`catchUpFirstAuthentication`), `['friends']` comprise.
 * Un écran qui charge la socket à la demande (l'onglet « Cercles », `useLevelRaisedLive`) déclenchait
 * donc, au milieu d'un témoin, une invalidation qui relisait les liens servis (vides en démonstration)
 * par-dessus le cache que le témoin venait de poser. Le moment dépendait de la charge du processus :
 * rouge une fois sur deux en suite combinée, vert seul.
 *
 * Attendre ici l'ouverture la place AVANT les témoins : `bun test` joue tous les fichiers dans un seul
 * processus, la connexion est un singleton, et une seconde attente rend tout de suite.
 */
export async function fixtureRealtimeSettled(): Promise<void> {
  const { watchLiveSocket } = await import('@/lib/api/realtime');
  const stops: Array<() => void> = [];
  await new Promise<void>((resolve) => {
    stops.push(
      watchLiveSocket(() => {
        resolve();
        return () => undefined;
      }),
    );
  });
  stops.forEach((stop) => stop());
}
