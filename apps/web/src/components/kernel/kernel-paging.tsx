import { useEffect, useRef, useState } from 'react';

import { LoadProblem, TextButton, useKernelText } from './kernel-parts';

type NextPageProps = {
  readonly isLoading: boolean;
  readonly onReach: () => void;
  /** Ce qui a empêché la suite : elle ne se redemande alors qu'au geste, jamais à la seule vue de la fin. */
  readonly problem?: string | null;
};

/** La suite se demande quand la fin de la grille paraît ; le bouton reste pour le clavier et les navigateurs sans observateur. */
export function NextPage({ isLoading, onReach, problem = null }: NextPageProps) {
  const text = useKernelText();
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onReach);
  latest.current = onReach;
  useEffect(() => {
    if (isLoading || problem !== null || ref.current === null || typeof IntersectionObserver === 'undefined') return;
    const watcher = new IntersectionObserver((seen) => seen.some(({ isIntersecting }) => isIntersecting) && latest.current());
    watcher.observe(ref.current);
    return () => watcher.disconnect();
  }, [isLoading, problem]);
  if (problem !== null) return <LoadProblem message={problem} onRetry={isLoading ? null : onReach} data="scene-more" />;
  return (
    <div ref={ref} data-scene-end className="grid justify-items-center">
      <TextButton disabled={isLoading} onClick={onReach} data="scene-more">
        {text.say('kernel.web.space.more')}
      </TextButton>
    </div>
  );
}

/** Les tuiles ajoutées chaque fois que la fin paraît (`KernelFeed.pageSize`). */
export const KERNEL_PAGE = 60;

/** La fenêtre d'une liste déjà en mémoire : elle grandit au défilement, et repart de zéro quand `of` change. */
export function useKernelWindow<T>(list: readonly T[], of: string): { readonly shown: readonly T[]; readonly more: (() => void) | null } {
  const [opened, setOpened] = useState({ of, count: KERNEL_PAGE });
  const count = opened.of === of ? opened.count : KERNEL_PAGE;
  return { shown: list.slice(0, count), more: count < list.length ? () => setOpened({ of, count: count + KERNEL_PAGE }) : null };
}
