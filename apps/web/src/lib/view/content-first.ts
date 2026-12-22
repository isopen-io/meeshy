/**
 * **LE CONTENU D'ABORD** (#25632) — ouverte à froid, une story attendait sa scène derrière la coquille : sitôt la
 * première peinture, la coquille lançait le temps réel, le chrome différé et ses hôtes, la pastille, les menus et la file
 * d'envoi, soit ~200 fichiers sur les mêmes six connexions que la visionneuse (mesuré,
 * `.amsf/benchmarks/web-story-premier-media.md`). Rien de tout cela ne se voit sur une story : sur `/story/$post`
 * (`route-table.tsx`), la coquille attend `shown`, que le lecteur résout quand son contenu est montré (`release`), ou le
 * plafond s'il ne le montre jamais. Ailleurs, `shown` est déjà résolu : la coquille part au premier rendu, comme avant.
 */

/** Le filet : une route qui ne montre rien en dix secondes (réseau coupé, chunk perdu) ne prive pas l'application de son temps réel. */
export const CONTENT_FIRST_CAP_MS = 10_000;

export type ContentFirst = { readonly shown: Promise<void>; readonly release: () => void };

export function contentFirst(pathname: string, timer: (fn: () => void, ms: number) => unknown = setTimeout): ContentFirst {
  let release = (): void => undefined;
  const shown = /^\/story\/[^/]+\/?$/.test(pathname)
    ? new Promise<void>((resolve) => {
        release = resolve;
        timer(resolve, CONTENT_FIRST_CAP_MS);
      })
    : Promise.resolve();
  return { shown, release: () => release() };
}

/** Lue à l'adresse d'ARRIVÉE, une fois : une story ouverte en naviguant trouve la coquille déjà partie. */
export const appContentFirst = contentFirst(typeof location === 'undefined' ? '' : location.pathname);
