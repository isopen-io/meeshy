import { createElement, type ComponentType } from 'react';

/**
 * UN CHUNK DONT L'ÉCHEC NE DURE PAS (#12914, #12915).
 *
 * `lazy()` garde le rejet de son `import()` jusqu'au rechargement de la page :
 * un chunk cherché hors ligne reste perdu, réseau revenu. Ici l'échec est
 * LEVÉ au rendu dans un `ChunkLoadError`, et c'est la frontière qui l'affiche
 * (`components/optional-chunk.tsx`) qui l'oublie, une fois rendu. Oublier
 * pendant le rendu relancerait l'`import()` dans le rejeu de React, sans fin
 * (#24632).
 *
 * Un préchargement et le rendu partagent UNE promesse (#10636), et un module
 * déjà là se rend dans le rendu même, sans passer par l'attente. Un
 * préchargement raté que personne n'attendait s'oublie de lui-même.
 */
export class ChunkLoadError extends Error {
  constructor(
    override readonly cause: unknown,
    /** Combien de chargements de ce chunk ont échoué depuis l'ouverture de la page. */
    readonly attempts: number,
    readonly forget: () => void,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'ChunkLoadError';
  }
}

type ViewModule<P> = { readonly default: ComponentType<P> };

export type RetryableChunk<P> = { readonly View: ComponentType<P>; readonly load: () => Promise<ViewModule<P>> };

export function retryableChunk<P extends object>(request: () => Promise<ViewModule<P>>): RetryableChunk<P> {
  let pending: Promise<ViewModule<P>> | null = null;
  let loaded: ComponentType<P> | null = null;
  let failure: ChunkLoadError | null = null;
  let awaited = false;
  let attempts = 0;

  const load = (): Promise<ViewModule<P>> => {
    pending ??= request().then(
      (module) => {
        loaded = module.default;
        return module;
      },
      (error: unknown) => {
        pending = null;
        attempts += 1;
        if (awaited) failure = new ChunkLoadError(error, attempts, () => { failure = null; });
        awaited = false;
        throw error;
      },
    );
    return pending;
  };

  function View(props: P) {
    if (loaded !== null) return createElement(loaded, props);
    if (failure !== null) throw failure;
    const request = load();
    awaited = true;
    throw request;
  }

  return { load, View };
}

/** `lazy()`, sans la mémoire de l'échec : la vue seule, à rendre sous un `OptionalChunk`. */
export const chunkView = <P extends object>(request: () => Promise<ViewModule<P>>): ComponentType<P> => retryableChunk(request).View;
