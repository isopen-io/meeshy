/**
 * **LE CODE CHARGÉ AVANT LE CONTRÔLE DU WORKER REJOINT SON SEAU** (#25664, D-269).
 *
 * Le précache ne porte que le socle hors ligne (`vite/precache-socle.ts`) ; le
 * reste du code se range à l'usage dans le seau `meeshy-code`, par la route
 * Cache-First de `vite/pwa.ts`. Une route de worker ne voit pourtant que les
 * requêtes d'une page qu'il CONTRÔLE : à la toute première visite, les chunks
 * chargés avant l'activation (le cadre, le catalogue d'interface, ce que
 * l'écran ouvert importe à la demande) partent en réseau nu et ne seraient
 * rangés nulle part. Rouvert hors ligne, le même écran manquerait alors d'un
 * chunk qu'il avait pourtant affiché.
 *
 * Une fois la page contrôlée, chacun de ces fichiers absent de tout seau est
 * redemandé À TRAVERS le worker : la route le range sous sa propre expiration,
 * et le cache HTTP (`immutable`, nginx) sert les octets déjà reçus. Rien n'est
 * écrit dans le Cache Storage depuis la page, pour que le plafond d'entrées du
 * seau compte tout ce qu'il contient.
 */
export type CodeCacheWarmupEnvironment = {
  readonly origin: string;
  readonly loaded: () => readonly string[];
  readonly controlled: () => Promise<void>;
  readonly cached: (url: string) => Promise<boolean>;
  readonly fetch: (url: string) => Promise<unknown>;
};

const CODE_ASSET = /^\/assets\/[^/]+\.(?:js|css)$/;

/** Les scripts et feuilles de `/assets/` de l'origine, une fois chacun, dans l'ordre de chargement. */
export function codeAssetsToWarm(urls: readonly string[], origin: string): readonly string[] {
  const code = urls.filter((href) => {
    const url = new URL(href, origin);
    return url.origin === origin && CODE_ASSET.test(url.pathname);
  });
  return [...new Set(code)];
}

/** Redemande, une fois la page contrôlée, le code qu'aucun seau ne porte ; rend les adresses redemandées. */
export async function warmCodeCache(env: CodeCacheWarmupEnvironment): Promise<readonly string[]> {
  await env.controlled();
  const candidates = codeAssetsToWarm(env.loaded(), env.origin);
  const absent = (await Promise.all(candidates.map(async (url) => ((await env.cached(url)) ? null : url)))).filter(
    (url): url is string => url !== null,
  );
  await Promise.all(absent.map((url) => env.fetch(url).catch(() => undefined)));
  return absent;
}

/** L'environnement réel : la page n'était contrôlée par aucun worker à son chargement. */
export function browserCodeCacheWarmup(): CodeCacheWarmupEnvironment {
  const container = navigator.serviceWorker;
  return {
    origin: window.location.origin,
    loaded: () =>
      typeof performance.getEntriesByType === 'function' ? performance.getEntriesByType('resource').map((entry) => entry.name) : [],
    controlled: () =>
      container.controller !== null
        ? Promise.resolve()
        : new Promise((resolve) => container.addEventListener('controllerchange', () => resolve(), { once: true })),
    cached: async (url) => (await caches.match(url)) !== undefined,
    fetch: (url) => fetch(url, { credentials: 'same-origin' }),
  };
}
