import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';

export function RevalidatingPill({ shown, label }: { readonly shown: boolean; readonly label: string }) {
  return (
    <div
      data-revalidating-pill={shown ? 'shown' : 'hidden'}
      className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center motion-reduce:transition-none"
      style={{ opacity: shown ? 1 : 0, transition: 'opacity var(--motion-rise-duration) var(--motion-rise)' }}
    >
      <MeeshyGlass as="span" className="flex items-center rounded-full p-2">
        <MeeshyProgressRing progress={null} label={null} diameter={14} />
        <span role="status" className="sr-only">
          {shown ? label : ''}
        </span>
      </MeeshyGlass>
    </div>
  );
}
