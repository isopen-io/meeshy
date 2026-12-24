/**
 * UN LECTEUR QUI A CHOISI LA TRADUCTION AUTOMATIQUE (#26314, #26310).
 *
 * Tout contenu se lit dans sa langue d'origine tant que la personne n'a rien
 * demandé. Un gate qui vérifie QUELLE traduction se lit place donc son lecteur
 * dans le mode automatique : le réglage du compte est posé dans le cache de
 * requêtes persisté (`src/lib/api/query-client.ts`), là où une visite
 * précédente l'aurait rangé.
 *
 * L'étiquette du cache porte le schéma, l'adresse de la passerelle et le compte.
 * Les deux premiers se LISENT dans un cache que l'application vient d'écrire :
 * recopiés ici, ils se périmeraient en silence et le cache serait rejeté.
 */
const CACHE_KEY = 'meeshy.query-cache';
const CACHE_WRITTEN_MS = 15_000;
const prefixes = new Map();

async function readBusterPrefix(browser, base) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  try {
    const page = await context.newPage();
    await page.goto(`${base}/chats`, { waitUntil: 'load' });
    const handle = await page.waitForFunction((key) => localStorage.getItem(key), CACHE_KEY, { timeout: CACHE_WRITTEN_MS });
    const { buster } = JSON.parse(await handle.jsonValue());
    return buster.slice(0, buster.lastIndexOf(':') + 1);
  } finally {
    await context.close();
  }
}

/** À appeler avant la première page du contexte. `userId` : le compte connecté, s'il y en a un. */
export async function readsTranslated(context, { base, userId = 'anonymous' }) {
  const browser = context.browser();
  if (!prefixes.has(base)) prefixes.set(base, readBusterPrefix(browser, base));
  const buster = `${await prefixes.get(base)}${userId}`;
  await context.addInitScript(
    ({ key, seal }) => {
      try {
        const kept = JSON.parse(localStorage.getItem(key) ?? 'null') ?? { buster: seal, state: { mutations: [], queries: [] }, reactions: {} };
        const queryKey = ['me', 'app-preferences'];
        const queryHash = JSON.stringify(queryKey);
        if (kept.buster !== seal || kept.state.queries.some((query) => query.queryHash === queryHash)) return;
        const state = {
          data: { translationDisplay: 'translated' },
          dataUpdateCount: 1,
          dataUpdatedAt: Date.now(),
          error: null,
          errorUpdateCount: 0,
          errorUpdatedAt: 0,
          fetchFailureCount: 0,
          fetchFailureReason: null,
          fetchMeta: null,
          isInvalidated: false,
          status: 'success',
          fetchStatus: 'idle',
        };
        localStorage.setItem(key, JSON.stringify({ ...kept, state: { ...kept.state, queries: [...kept.state.queries, { queryKey, queryHash, state }] } }));
      } catch {
        /* Page sans stockage (about:blank) : rien à poser. */
      }
    },
    { key: CACHE_KEY, seal: buster },
  );
}
