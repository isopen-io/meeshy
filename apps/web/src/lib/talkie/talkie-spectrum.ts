const REST_FLOOR = 0.5;

const clamp01 = (value: number): number => Math.min(Math.max(value, 0), 1);

export function spectrumFallbackLevel({ samples, fraction }: { readonly samples: readonly number[]; readonly fraction: number }): number {
  if (samples.length === 0) return 0;
  const low = Math.min(...samples);
  const high = Math.max(...samples);
  const at = clamp01(Number.isFinite(fraction) ? fraction : 0) * (samples.length - 1);
  const before = Math.floor(at);
  const after = Math.min(before + 1, samples.length - 1);
  const sample = (samples[before] ?? 0) + ((samples[after] ?? 0) - (samples[before] ?? 0)) * (at - before);
  return high === low ? REST_FLOOR : clamp01((sample - low) / (high - low));
}

export function spectrumRestLevel(params: { readonly samples: readonly number[]; readonly fraction: number }): number {
  return Math.max(REST_FLOOR, spectrumFallbackLevel(params));
}
