import { Component, Suspense, type ErrorInfo, type ReactNode } from 'react';

import { ChunkLoadError } from '@/lib/view/retryable-chunk';

/**
 * UN CHROME CHARGÉ À LA DEMANDE QUI NE VIENT PAS NE PEINT RIEN — et ne fige rien.
 *
 * `lazy()` garde le rejet de son `import()` et le LÈVE à chaque rendu ; `chunkView` (`lib/view/retryable-chunk.ts`) le lève aussi, puis l'oublie. Hors ligne, c'est le cas nominal d'un chunk
 * cherché tard (armé au repos, au premier besoin) : sans frontière, l'erreur remonte jusqu'à la racine. Preact y
 * abandonne toute sa file de rendu — les composants qui y attendaient restent marqués « à repeindre » et ne se
 * repeignent plus jamais (le fil ne montre ni la bulle « Non envoyé » ni le champ vidé, mesuré sur
 * `check-thread-states.mjs`) ; React, lui, démonte la racine entière.
 *
 * Réservé au chrome OPTIONNEL de la coquille (`fallback={null}` déjà) : son absence se tait, comme son attente.
 */
type State = { readonly error: unknown };

type Failed = ReactNode | ((failure: { readonly error: unknown; readonly retry: () => void }) => ReactNode);

type BoundaryProps = { readonly children: ReactNode; readonly failed: Failed };

/** Les reprises qui suivent un retour du réseau : le navigateur peut rendre une fois encore l'échec d'avant la coupure, puis la connexion mettre un instant à servir. */
export const COMEBACK_DELAYS_MS: readonly number[] = [0, 1_500];

/**
 * LA FRONTIÈRE D'UN CHUNK, celle du chrome optionnel comme celle d'un écran (`lib/router.tsx`). L'échec d'un
 * `retryableChunk` s'oublie une fois affiché : le retour du réseau, un « Réessayer » ou la prochaine montée le
 * rechargent (#12914) ; le retour du réseau insiste, un nombre borné de fois (`COMEBACK_DELAYS_MS`). Une panne du composant lui-même n'est pas relancée par le réseau, qui n'y peut rien.
 */
export class ChunkFailureBoundary extends Component<BoundaryProps, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error ?? new Error('unknown') };
  }

  private comeback: readonly number[] = [];
  private pending: ReturnType<typeof setTimeout> | undefined;

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[optional-chunk]', error, info.componentStack ?? '');
    if (!(error instanceof ChunkLoadError)) return;
    error.forget();
    window.addEventListener('online', this.onOnline);
    const [delay, ...later] = this.comeback;
    this.comeback = later;
    if (delay !== undefined) this.pending = setTimeout(this.retry, delay);
  }

  override componentWillUnmount(): void {
    this.disarm();
  }

  private disarm(): void {
    window.removeEventListener('online', this.onOnline);
    clearTimeout(this.pending);
  }

  private readonly onOnline = (): void => {
    this.comeback = COMEBACK_DELAYS_MS;
    this.retry();
  };

  readonly retry = (): void => {
    this.disarm();
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (error === null) return this.props.children;
    const { failed } = this.props;
    return typeof failed === 'function' ? failed({ error, retry: this.retry }) : failed;
  }
}

/** `failed` : ce qui reste à la place d'un chunk qui ne vient pas — rien par défaut ; la sortie d'un mode, qui ne doit jamais enfermer (#24632). */
export function OptionalChunk({ children, fallback = null, failed = null }: { readonly children: ReactNode; readonly fallback?: ReactNode; readonly failed?: ReactNode }) {
  return (
    <ChunkFailureBoundary failed={failed}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </ChunkFailureBoundary>
  );
}
