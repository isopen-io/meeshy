import { describe, expect, test } from 'bun:test';

import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';
import type { SafeStorage } from '@/lib/storage';

import { audioAutoplayPreference, audioAutoplayStorageKey, hasAnotherAudio, nextAutoplayed } from './audio-autoplay';
import { startsAlone } from './voice-starts-alone';

/** LA LECTURE AUTOMATIQUE DU PLEIN ÉCRAN AUDIO (#26782) — ce qui suit un vocal terminé, et le choix retenu par compte. */
const piece = (id: string, partial: Partial<Attachment> = {}): Attachment =>
  ({ ...attachmentDefaults, id, messageId: `m-${id}`, mimeType: 'audio/mp4', fileUrl: `https://cdn.meeshy.me/${id}.m4a`, ...partial }) as Attachment;

const always = (): boolean => true;

const storage = (): SafeStorage & { readonly raw: Map<string, string> } => {
  const raw = new Map<string, string>();
  return { raw, getItem: (key) => raw.get(key) ?? null, setItem: (key, value) => void raw.set(key, value), removeItem: (key) => void raw.delete(key) };
};

describe('ce qui suit un vocal terminé', () => {
  test('le vocal suivant ; le dernier n’a pas de suite', () => {
    const items = [piece('a'), piece('b')];
    expect(nextAutoplayed({ items, index: 0, startsAloneAt: always })).toBe(1);
    expect(nextAutoplayed({ items, index: 1, startsAloneAt: always })).toBeNull();
  });

  test('une image entre deux vocaux se saute', () => {
    const items = [piece('a'), piece('photo', { mimeType: 'image/jpeg' }), piece('b')];
    expect(nextAutoplayed({ items, index: 0, startsAloneAt: always })).toBe(2);
  });

  test('un vocal qui ne se lance jamais seul se saute ; s’il ne reste que lui, la lecture s’arrête', () => {
    const items = [piece('a'), piece('ephemere'), piece('b'), piece('vue-unique')];
    const startsAloneAt = (index: number): boolean => index !== 1 && index !== 3;
    expect(nextAutoplayed({ items, index: 0, startsAloneAt })).toBe(2);
    expect(nextAutoplayed({ items, index: 2, startsAloneAt })).toBeNull();
  });

  test('l’interrupteur n’a de sens que s’il existe un autre vocal', () => {
    expect(hasAnotherAudio([piece('a')], 0)).toBe(false);
    expect(hasAnotherAudio([piece('a'), piece('photo', { mimeType: 'image/jpeg' })], 0)).toBe(false);
    expect(hasAnotherAudio([piece('a'), piece('b')], 1)).toBe(true);
  });
});

describe('ce qui ne se lance jamais seul', () => {
  const attachment = piece('a');

  test('un vocal ordinaire se lance, même chiffré', () => {
    expect(startsAlone({ message: { effectFlags: 0 }, attachment })).toBe(true);
    expect(startsAlone({ message: { effectFlags: 0 }, attachment: piece('a', { isEncrypted: true }) })).toBe(true);
  });

  test('éphémère, après lecture, vue unique, flouté : jamais', () => {
    const refused = [
      { expiresAt: '2026-12-28T12:00:00.000Z' },
      { ephemeralDuration: 60, effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL },
      { effectFlags: MESSAGE_EFFECT_FLAGS.EPHEMERAL_AFTER_READ },
      { isViewOnce: true },
      { isBlurred: true },
    ];
    expect(refused.map((message) => startsAlone({ message, attachment }))).toEqual(refused.map(() => false));
  });

  test('une pièce masquée d’un message ordinaire : jamais', () => {
    expect(startsAlone({ message: { effectFlags: 0 }, attachment: piece('a', { isViewOnce: true }) })).toBe(false);
    expect(startsAlone({ message: { effectFlags: 0 }, attachment: piece('a', { isBlurred: true }) })).toBe(false);
  });
});

describe('le choix retenu', () => {
  test('éteint tant que la personne n’a rien choisi', () => {
    expect(audioAutoplayPreference(storage()).isOn('u_a')).toBe(false);
  });

  test('se retient d’une ouverture à l’autre, et se retire', () => {
    const disk = storage();
    audioAutoplayPreference(disk).set('u_a', true);
    expect(audioAutoplayPreference(disk).isOn('u_a')).toBe(true);
    audioAutoplayPreference(disk).set('u_a', false);
    expect(audioAutoplayPreference(disk).isOn('u_a')).toBe(false);
    expect(disk.raw.size).toBe(0);
  });

  test('chaque compte garde le sien, sous une clé que la déconnexion efface', () => {
    const disk = storage();
    audioAutoplayPreference(disk).set('u_a', true);
    expect(audioAutoplayPreference(disk).isOn('u_b')).toBe(false);
    expect([...disk.raw.keys()]).toEqual([audioAutoplayStorageKey('u_a')]);
    expect(audioAutoplayStorageKey('u_a')).toBe('meeshy.audio-autoplay.u_a');
  });

  test('un stockage qui refuse tout ne lève rien, et le choix tient la séance', () => {
    const refusing: SafeStorage = {
      getItem: () => {
        throw new Error('refusé');
      },
      setItem: () => {
        throw new Error('plein');
      },
      removeItem: () => {
        throw new Error('refusé');
      },
    };
    const preference = audioAutoplayPreference(refusing);
    expect(preference.isOn('u_a')).toBe(false);
    expect(() => preference.set('u_a', true)).not.toThrow();
    expect(preference.isOn('u_a')).toBe(true);
    expect(() => preference.set('u_a', false)).not.toThrow();
    expect(preference.isOn('u_a')).toBe(false);
  });

  test('les pages ouvertes l’apprennent aussitôt', () => {
    const preference = audioAutoplayPreference(storage());
    let told = 0;
    const forget = preference.subscribe(() => {
      told += 1;
    });
    preference.set('u_a', true);
    preference.set('u_a', true);
    forget();
    preference.set('u_a', false);
    expect(told).toBe(1);
  });
});
