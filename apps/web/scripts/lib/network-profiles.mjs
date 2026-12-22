/**
 * LES RÉSEAUX ÉMULÉS DES MESURES NAVIGATEUR, écrits une fois (#25561) — passés tels quels à
 * `Network.emulateNetworkConditions` (CDP). `4g` : 9 Mbit/s descendant, 1,5 montant, 60 ms de latence ; `slow4g` : le
 * profil mobile de Lighthouse (1,6 Mbit/s, 150 ms). Un nom inconnu ou absent rend `null` : réseau local.
 */
export const NETWORKS = {
  '4g': { offline: false, latency: 60, downloadThroughput: (9 * 1024 * 1024) / 8, uploadThroughput: (1.5 * 1024 * 1024) / 8 },
  slow4g: { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 },
};

export const networkNamed = (name) => NETWORKS[name ?? ''] ?? null;
