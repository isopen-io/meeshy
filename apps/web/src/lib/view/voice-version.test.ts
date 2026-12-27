import { beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { voiceOriginOf } from '@/components/voice-bubble-parts';
import { resolveAudioTrack } from '@/lib/api/prism';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { listensToVersion } from './voice-version';

const WITH_TRACK = { type: 'audio', transcription: 'Bonjour', url: 'https://cdn.meeshy.me/fr.m4a', createdAt: '2026-12-24T09:00:00.000Z' };
const WITHOUT_TRACK = { type: 'audio', transcription: 'Bonjour', url: '', createdAt: '2026-12-24T09:00:00.000Z' };

const voice = (fr: object | null, over: Partial<Message> = {}): Message =>
  ({
    id: 'm-1',
    content: '',
    originalLanguage: 'es',
    translations: [],
    attachments: [{ id: 'a-1', mimeType: 'audio/mp4', fileUrl: 'https://cdn.meeshy.me/es.m4a', transcription: { type: 'audio', text: 'Hola', language: 'es' }, translations: fr === null ? {} : { fr } }],
    ...over,
  }) as unknown as Message;

const listens = (message: Message, action: Parameters<typeof listensToVersion>[0]['action'], chosen?: string) => listensToVersion({ message, action, chosen, languages: [] });

beforeAll(async () => {
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map(loadInterfaceCatalog));
});

describe('la marque d’un vocal dit « Écouter » quand il y a une voix à entendre (#26429)', () => {
  test('la voix traduite est là, ou se demande', () => {
    expect(listens(voice(WITH_TRACK), { action: 'translate', language: 'fr', state: 'ready' })).toBe(true);
    expect(listens(voice(null), { action: 'translate', language: 'fr', state: 'request' })).toBe(true);
    expect(listens(voice(WITH_TRACK), { action: 'show-original' }, 'fr')).toBe(true);
  });

  test('une transcription traduite sans voix se lit : jamais « Écouter »', () => {
    expect(listens(voice(WITHOUT_TRACK), { action: 'translate', language: 'fr', state: 'ready' })).toBe(false);
    expect(listens(voice(WITHOUT_TRACK), { action: 'show-original' }, 'fr')).toBe(false);
  });

  test('un vocal accompagné d’un texte, et un message écrit, se lisent', () => {
    expect(listens(voice(WITH_TRACK, { content: 'Escucha' }), { action: 'translate', language: 'fr', state: 'ready' })).toBe(false);
    expect(listens(voice(null, { attachments: [], content: 'Hola' }), { action: 'translate', language: 'fr', state: 'request' })).toBe(false);
  });
});

describe('la voix qu’on entend se nomme (#26429)', () => {
  const track = (translations: unknown, servedLanguage = 'fr') => resolveAudioTrack({ servedLanguage, originalLanguage: 'es', originalUrl: 'https://cdn.meeshy.me/es.m4a', translations });

  test('clonée : par le prénom de l’auteur ; sans nom, elle se dit clonée quand même', () => {
    const cloned = track({ fr: { ...WITH_TRACK, cloned: true } });
    expect(voiceOriginOf('fr', cloned, 'Lucía Ortega')).toBe('Voix clonée de Lucía, en français');
    expect(voiceOriginOf('fr', cloned, undefined)).toBe('Voix clonée, en français');
  });

  test('de synthèse quand la piste n’est pas dite clonée', () => {
    expect(voiceOriginOf('fr', track({ fr: WITH_TRACK }), 'Lucía')).toBe('Voix de synthèse, en français');
    expect(voiceOriginOf('fr', track({ fr: { ...WITH_TRACK, cloned: false } }), 'Lucía')).toBe('Voix de synthèse, en français');
  });

  test('l’original ne dit rien', () => {
    expect(voiceOriginOf('fr', track({ fr: WITH_TRACK }, 'es'), 'Lucía')).toBeNull();
    expect(voiceOriginOf('fr', track({ fr: WITHOUT_TRACK }), 'Lucía')).toBeNull();
  });

  test('dans les sept langues, clonée et de synthèse ne se confondent pas', () => {
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      expect(voiceOriginOf(language, track({ fr: { ...WITH_TRACK, cloned: true } }), 'Lucía')).toContain('Lucía');
      expect(voiceOriginOf(language, track({ fr: { ...WITH_TRACK, cloned: true } }), undefined)).not.toBe(voiceOriginOf(language, track({ fr: WITH_TRACK }), undefined));
    }
  });
});
