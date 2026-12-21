import { Component, Suspense, type ErrorInfo, type ReactNode } from 'react';

/**
 * UN CHROME CHARGÉ À LA DEMANDE QUI NE VIENT PAS NE PEINT RIEN — et ne fige rien.
 *
 * `lazy()` garde le rejet de son `import()` et le LÈVE à chaque rendu. Hors ligne, c'est le cas nominal d'un chunk
 * cherché tard (armé au repos, au premier besoin) : sans frontière, l'erreur remonte jusqu'à la racine. Preact y
 * abandonne toute sa file de rendu — les composants qui y attendaient restent marqués « à repeindre » et ne se
 * repeignent plus jamais (le fil ne montre ni la bulle « Non envoyé » ni le champ vidé, mesuré sur
 * `check-thread-states.mjs`) ; React, lui, démonte la racine entière.
 *
 * Réservé au chrome OPTIONNEL de la coquille (`fallback={null}` déjà) : son absence se tait, comme son attente.
 */
type State = { readonly failed: boolean };

type BoundaryProps = { readonly children: ReactNode; readonly failed: ReactNode };

class ChunkFailureBoundary extends Component<BoundaryProps, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error('[optional-chunk]', error, info.componentStack ?? '');
  }

  override render(): ReactNode {
    return this.state.failed ? this.props.failed : this.props.children;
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
