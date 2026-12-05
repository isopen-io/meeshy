export type TrackLeap = 'backward' | 'forward';

type TrackKey = {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly target: EventTarget | null;
};

const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

const typesText = (target: EventTarget | null): boolean => target instanceof Element && target.closest(EDITABLE) !== null;

export function trackLeapOf(event: TrackKey): TrackLeap | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  if (event.shiftKey) return event.key === 'ArrowRight' ? 'forward' : event.key === 'ArrowLeft' ? 'backward' : null;
  if (typesText(event.target)) return null;
  const letter = event.key.toLowerCase();
  return letter === 'l' ? 'forward' : letter === 'j' ? 'backward' : null;
}
