import { describe, expect, test } from 'bun:test';

import { lazyPreview } from './engine-defaults';
import type { EnginePreview, EnginePreviewDeps } from './engine-preview';

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const recording = () => {
  const seen: string[] = [];
  const port: EnginePreview = {
    ringing: () => void seen.push('ringing'),
    receive: (event) => void seen.push(`receive:${event}`),
    setVideoTrack: () => void seen.push('track'),
    hear: (audible) => void seen.push(`hear:${audible}`),
    begin: () => void seen.push('begin'),
    setAudio: (sends) => void seen.push(`audio:${sends}`),
    setVideo: (sends) => void seen.push(`video:${sends}`),
    close: () => void seen.push('close'),
  };
  return { seen, load: () => Promise.resolve({ createEnginePreview: (_deps: EnginePreviewDeps) => port }) };
};

const ctx = {} as EnginePreviewDeps;

describe('lazyPreview — l\'aperçu avant décroché, chargé à la demande (#24459)', () => {
  test('les gestes arrivés avant le chunk passent dans l\'ordre, fermeture comprise, puis tout de suite', async () => {
    const { seen, load } = recording();
    const preview = lazyPreview(ctx, load);
    preview.ringing();
    preview.hear(true);
    preview.close();
    expect(seen).toEqual([]);
    await settle();
    expect(seen).toEqual(['ringing', 'hear:true', 'close']);
    preview.setAudio(false);
    expect(seen).toEqual(['ringing', 'hear:true', 'close', 'audio:false']);
  });

  test('un chunk absent ne fige rien : le geste attendant se perd, le suivant retente le chargement', async () => {
    const seen: string[] = [];
    let attempts = 0;
    const load = () => {
      attempts += 1;
      return attempts === 1
        ? Promise.reject(new Error('chunk absent'))
        : Promise.resolve({ createEnginePreview: () => ({ begin: () => void seen.push('begin') }) as unknown as EnginePreview });
    };
    const preview = lazyPreview(ctx, load);
    preview.close();
    await settle();
    preview.begin();
    await settle();
    expect(attempts).toBe(2);
    expect(seen).toEqual(['begin']);
  });
});
