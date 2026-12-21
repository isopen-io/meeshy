import { MeeshySkeleton } from './kit/meeshy-skeleton';

const ROW_KEYS = ['a', 'b', 'c', 'd', 'e'] as const;

export function GameSkeletonRows({ count }: { readonly count: 3 | 5 }) {
  return (
    <div role="status" aria-busy="true" data-game-skeleton="" className="flex flex-col gap-1">
      {ROW_KEYS.slice(0, count).map((key) => (
        <MeeshySkeleton key={key} shape={{ kind: 'line', height: 44 }} />
      ))}
    </div>
  );
}
