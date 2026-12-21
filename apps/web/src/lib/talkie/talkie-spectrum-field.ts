import { TALKIE_WAVE_FRAME_MS, talkieWaveSmoothed, type TalkieLevelReading } from './talkie-header-law';

export const TALKIE_FIELD_BANDS = 120;
export const TALKIE_FIELD_BIRTH_SCALE = 0.3;
export const TALKIE_FIELD_REDUCED_LEVEL = 0.5;
const VEIL_SILENT = 0.06;
const VEIL_FULL = 0.22;
const MAX_STEP_MS = 250;

export const talkieFieldVeil = (level: number): number => VEIL_SILENT + (VEIL_FULL - VEIL_SILENT) * Math.min(Math.max(level, 0), 1);

export function talkieFieldBandCount({ width, barWidth, gap }: { readonly width: number; readonly barWidth: number; readonly gap: number }): number {
  const fitting = Math.floor((width + gap) / Math.max(barWidth + gap, 1));
  return Math.min(Math.max(fitting, 1), TALKIE_FIELD_BANDS);
}

export function startTalkieField({
  reading,
  reduced,
  draw,
  veil,
  schedule,
  cancel,
}: {
  readonly reading: TalkieLevelReading;
  readonly reduced: boolean;
  readonly draw: (level: number, timeS: number) => void;
  readonly veil: (opacity: number) => void;
  readonly schedule: (callback: (time: number) => void) => number;
  readonly cancel: (handle: number) => void;
}): () => void {
  if (reduced) {
    draw(TALKIE_FIELD_REDUCED_LEVEL, 0);
    veil(talkieFieldVeil(TALKIE_FIELD_REDUCED_LEVEL));
    return () => undefined;
  }
  const state: { smoothed: number; last: number | null; handle: number } = { smoothed: 0, last: null, handle: 0 };
  const frame = (nowMs: number | null): void => {
    const dtMs = state.last === null || nowMs === null ? TALKIE_WAVE_FRAME_MS : Math.min(Math.max(nowMs - state.last, 0), MAX_STEP_MS);
    state.last = nowMs;
    state.smoothed = nowMs === null ? 0 : talkieWaveSmoothed(state.smoothed, reading.level(), dtMs);
    draw(state.smoothed, nowMs === null ? 0 : nowMs / 1_000);
    veil(talkieFieldVeil(state.smoothed));
    state.handle = schedule(frame);
  };
  frame(null);
  return () => cancel(state.handle);
}
