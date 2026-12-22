import { MeeshyProgressRing } from './kit/meeshy-progress-ring';

export function AuthBusyRing() {
  return (
    <span data-auth-busy className="inline-flex">
      <MeeshyProgressRing progress={null} label={null} diameter={18} tint={{ solid: 'currentColor' }} />
    </span>
  );
}
