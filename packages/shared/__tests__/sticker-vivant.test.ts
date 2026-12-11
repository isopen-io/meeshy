import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { STICKER_INSTANT_FIELDS, STICKER_INSTANT_TABS } from '../types/sticker-instant-tabs';
import {
  STICKER_VIVANT_MAX_DATA,
  STICKER_VIVANT_MAX_LENGTH,
  STICKER_VIVANT_TIME_ZONE_SLOT,
  STICKER_VIVANTS,
  stickerVivantClock,
  stickerVivantHands,
  stickerVivantOf,
  stickerVivantSlots,
  stickerVivantTemplateId,
} from '../types/sticker-vivant';

const vivant = (id: string) => {
  const found = STICKER_VIVANTS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`Instant vivant inconnu : ${id}`);
  return found;
};

describe('les Instants vivants écrivent leur donnée dans leur dessin (#23432)', () => {
  it('chaque Instant porte au plus trois données, l’heure lue en direct comprise', () => {
    STICKER_VIVANTS.forEach((v) => {
      expect(v.data.length + (v.live ? 1 : 0), v.id).toBeLessThanOrEqual(STICKER_VIVANT_MAX_DATA);
      expect(v.data.length, v.id).toBeGreaterThan(0);
      expect(new Set(v.data).size, v.id).toBe(v.data.length);
      v.data.forEach((datum) => expect(STICKER_INSTANT_FIELDS, v.id).toContain(datum));
    });
  });

  it('chaque onglet des Instants sert au moins un Instant vivant', () => {
    STICKER_INSTANT_TABS.forEach((tab) => expect(STICKER_VIVANTS.some((v) => v.tab === tab), tab).toBe(true));
  });

  it('les premiers stickers live sont des horloges, et une horloge ne reçoit pas son heure', () => {
    const live = STICKER_VIVANTS.filter((v) => v.live);
    expect(live.map((v) => v.id)).toEqual(['horloge', 'flip', 'reveil', 'neon']);
    live.forEach((v) => {
      expect(v.tab).toBe('heure');
      expect(v.data).not.toContain('heure');
    });
  });

  it('un templateId « vivant.<id> » désigne son Instant, et rien d’autre n’en désigne', () => {
    STICKER_VIVANTS.forEach((v) => expect(stickerVivantOf(stickerVivantTemplateId(v))).toBe(v));
    expect(stickerVivantOf('vivant.inconnu')).toBeUndefined();
    expect(stickerVivantOf('mee.instant-soleil')).toBeUndefined();
    expect(stickerVivantOf(undefined)).toBeUndefined();
    expect(stickerVivantOf(null)).toBeUndefined();
  });

  it('ce qui part : les données montrées de l’Instant, sans les autres, sans les vides', () => {
    const slots = stickerVivantSlots(vivant('epingle'), { lieu: ' Lyon ', date: '', texte: 'On y est', batterie: '80 %' });
    expect(slots).toEqual({ lieu: 'Lyon', texte: 'On y est' });
  });

  it('une horloge en direct emporte le fuseau de l’expéditeur ; un Instant figé, jamais', () => {
    expect(stickerVivantSlots(vivant('horloge'), { lieu: 'Tokyo' }, 'Asia/Tokyo')).toEqual({
      lieu: 'Tokyo',
      [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Asia/Tokyo',
    });
    expect(stickerVivantSlots(vivant('calendrier'), { date: '11 déc.' }, 'Asia/Tokyo')).toEqual({ date: '11 déc.' });
    expect(stickerVivantSlots(vivant('neon'), { texte: 'Tard' }, '  ')).toEqual({ texte: 'Tard' });
  });

  it('une valeur trop longue se coupe à la longueur que le dessin loge', () => {
    const long = 'x'.repeat(STICKER_VIVANT_MAX_LENGTH + 10);
    const shown = stickerVivantSlots(vivant('bulle'), { texte: long }).texte ?? '';
    expect(shown.length).toBe(STICKER_VIVANT_MAX_LENGTH);
    expect(shown.endsWith('…')).toBe(true);
  });
});

describe('l’horloge en direct lit l’heure du fuseau de l’expéditeur', () => {
  const at = new Date('2026-12-11T17:42:30Z');

  it('au fuseau donné', () => {
    expect(stickerVivantClock(at, 'Europe/Paris')).toEqual({ hour: 18, minute: 42, second: 30 });
    expect(stickerVivantClock(at, 'Asia/Tokyo')).toEqual({ hour: 2, minute: 42, second: 30 });
  });

  it('un fuseau invalide ou absent rend l’heure du lecteur, sans lever', () => {
    expect(() => stickerVivantClock(at, 'Mars/Olympus')).not.toThrow();
    expect(stickerVivantClock(at, 'Mars/Olympus')).toEqual(stickerVivantClock(at));
  });

  it('l’aiguille des heures avance avec les minutes, celle des minutes avec les secondes', () => {
    expect(stickerVivantHands({ hour: 18, minute: 30, second: 0 })).toEqual({ hour: 195, minute: 180, second: 0 });
    expect(stickerVivantHands({ hour: 0, minute: 0, second: 30 })).toEqual({ hour: 0.25, minute: 3, second: 180 });
  });
});

describe('le miroir Swift dit les mêmes Instants vivants', () => {
  const swift = readFileSync(
    join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers/StickerVivant.swift'),
    'utf8',
  );

  it('le préfixe, l’emplacement du fuseau et les plafonds', () => {
    expect(swift).toContain('public static let prefix = "vivant."');
    expect(swift).toContain(`public static let timeZoneSlot = "${STICKER_VIVANT_TIME_ZONE_SLOT}"`);
    expect(swift).toContain(`public static let maxData = ${STICKER_VIVANT_MAX_DATA}`);
    expect(swift).toContain(`public static let maxLength = ${STICKER_VIVANT_MAX_LENGTH}`);
  });

  it('chaque Instant, avec son onglet, ses données, son direct et son repli, dans le même ordre', () => {
    const declared = [...swift.matchAll(/^\s*case (\w+)$/gm)].map((match) => match[1]);
    expect(declared).toEqual(STICKER_VIVANTS.map((v) => v.id));
    STICKER_VIVANTS.forEach((v) => {
      const line = `.${v.id}: Spec(tab: .${v.tab}, data: [${v.data.map((d) => `.${d}`).join(', ')}], live: ${String(v.live)}, emoji: "${v.emoji}")`;
      expect(swift, v.id).toContain(line);
    });
  });
});
