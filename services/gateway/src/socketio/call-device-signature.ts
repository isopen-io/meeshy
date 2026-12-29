/**
 * #26712 — CE QUE LA POIGNÉE DE MAIN DIT D'UN APPAREIL. Le protocole ne porte aucune identité d'appareil : le
 * navigateur (ou la pile réseau) et la plateforme déclarée sont le seul discriminant qui survive à une
 * reconnexion. Deux appareils identiques ont la même signature et gardent le comportement d'avant.
 */
export type DeviceHandshake = {
  readonly issued?: number;
  readonly headers?: Readonly<Record<string, string | ReadonlyArray<string> | undefined>>;
};

export const deviceSignatureOf = (handshake: DeviceHandshake | undefined): string =>
  [handshake?.headers?.['user-agent'], handshake?.headers?.['x-meeshy-platform']].map((value) => String(value ?? '')).join('|');
