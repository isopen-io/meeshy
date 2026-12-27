/**
 * LES CLÉS DE CACHE DES LISTES DE CARTES, SEULES (#7227, #26655) — le registre des caisses (`card-caches.ts`), les gestes
 * et le temps réel les lisent sans emporter la lecture qui les remplit (`feed.ts`, `reels.ts`, `bookmarked-posts.ts`) :
 * ni la visionneuse de stories, qui n'appelle aucune des trois, ni le morceau `realtime`, où Rollup la compterait deux
 * fois (mesuré sur les Réels : 6,13 Ko gzip devenaient 9,31 Ko). Aucune fonction réseau ici, jamais.
 */
export const FEED_QUERY_KEY = ['feed'] as const;

export const REELS_QUERY_ROOT = ['reels'] as const;

export const reelsQueryKey = (seed?: string) => [...REELS_QUERY_ROOT, seed ?? ''] as const;

/**
 * Les publications enregistrées : une SEULE clé, ce corpus est celui du lecteur connecté. C'est aussi celle que le geste
 * bascule (`feed-gestures.ts`) et que l'écho temps réel écrit (`feed-realtime.ts`) : deux clés feraient deux vérités.
 */
export const BOOKMARKS_QUERY_KEY = ['bookmarked-posts'] as const;
