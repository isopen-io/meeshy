import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { DeliveredTracks, withVoiceModel, type Delivery } from '../DeliveredTracks';

const HOUR = 60 * 60_000;
const entry = (over: object = {}) => ({ type: 'audio', transcription: 'Hello', url: '/en.mp3', createdAt: new Date(1_000), updatedAt: new Date(1_000), ...over }) as Delivery['entry'];
const delivery = (): Delivery => ({ entry: entry(), announcedAs: 'audioTranslationReady' });
const event = (taskId: string, attachmentId = 'att') => ({ taskId, attachmentId, language: 'en' });

describe('DeliveredTracks', () => {
  let now = 1_800_000_000_000;
  beforeEach(() => { now = 1_800_000_000_000; jest.spyOn(Date, 'now').mockImplementation(() => now); });
  afterEach(() => jest.restoreAllMocks());

  it('rend ce qu une tâche a livré, une seule fois', async () => {
    const tracks = new DeliveredTracks();
    tracks.track(event('task'), Promise.resolve(delivery()));

    expect([...(await tracks.take(event('task'))).keys()]).toEqual(['en']);
    expect((await tracks.take(event('task'))).size).toBe(0);
  });

  it('ne rend jamais la piste d une autre pièce jointe', async () => {
    const tracks = new DeliveredTracks();
    tracks.track(event('task', 'first'), Promise.resolve(delivery()));

    expect((await tracks.take(event('task', 'second'))).size).toBe(0);
  });

  it('oublie une tâche dont le résultat final n est jamais venu', async () => {
    const tracks = new DeliveredTracks();
    tracks.track(event('abandoned'), Promise.resolve(delivery()));
    now += HOUR / 2;
    tracks.track(event('recent'), Promise.resolve(delivery()));
    now += HOUR / 2;
    tracks.track(event('other'), Promise.resolve(delivery()));

    expect((await tracks.take(event('abandoned'))).size).toBe(0);
    expect((await tracks.take(event('recent'))).size).toBe(1);
  });
});

describe('withVoiceModel', () => {
  it('ajoute le modèle de voix à la version inscrite, sans rendre une piste retirée entre-temps', () => {
    const stored = { ...entry(), updatedAt: new Date(1_000).toISOString(), deletedAt: '2026-01-01' } as unknown as Delivery['entry'];

    expect(withVoiceModel(entry(), stored, 'speaker')).toEqual({ ...stored, voiceModelId: 'speaker' });
  });

  it('laisse telle quelle une version plus récente', () => {
    const newer = entry({ updatedAt: new Date(2_000), transcription: 'newer' });

    expect(withVoiceModel(entry(), newer, 'speaker')).toBe(newer);
  });

  it('remet la langue si elle manque', () => {
    expect(withVoiceModel(entry(), undefined, 'speaker')).toEqual({ ...entry(), voiceModelId: 'speaker' });
  });
});
