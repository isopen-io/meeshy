import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { STICKER_INSTANT_FIELDS, STICKER_INSTANT_MAX_DATA } from '../types/sticker-instant-tabs';
import {
  STICKER_VIVANT_MAX_LENGTH,
  STICKER_VIVANT_TIME_ZONE_SLOT,
  STICKER_VIVANTS,
  stickerVivantClock,
  stickerVivantHands,
  stickerVivantOf,
  stickerVivantSlots,
  stickerVivantTemplateId,
  stickerVivantWritten,
} from '../types/sticker-vivant';

const horloge = () => {
  const found = STICKER_VIVANTS.find((candidate) => candidate.id === 'horloge');
  if (found === undefined) throw new Error('l’horloge vivante manque');
  return found;
};

describe('un sticker vivant est un Instant dont une donnée se met à jour par événement (#23432)', () => {
  it('un sticker Instant porte au plus trois données', () => {
    expect(STICKER_INSTANT_MAX_DATA).toBe(3);
  });

  it('chaque sticker vivant porte au plus trois données, la vivante comprise, et la vivante en est une', () => {
    STICKER_VIVANTS.forEach((v) => {
      expect(v.data.length, v.id).toBeLessThanOrEqual(STICKER_INSTANT_MAX_DATA);
      expect(new Set(v.data).size, v.id).toBe(v.data.length);
      expect(v.data, v.id).toContain(v.live);
      v.data.forEach((datum) => expect(STICKER_INSTANT_FIELDS, v.id).toContain(datum));
    });
  });

  it('le premier, l’exemple, est l’horloge : l’heure vit, le lieu et un mot se saisissent', () => {
    expect(STICKER_VIVANTS.map((v) => v.id)).toEqual(['horloge']);
    expect(horloge()).toMatchObject({ tab: 'heure', live: 'heure', data: ['heure', 'lieu', 'texte'] });
    expect(stickerVivantWritten(horloge())).toEqual(['lieu', 'texte']);
  });

  it('un templateId « vivant.<id> » désigne son sticker, et rien d’autre n’en désigne', () => {
    STICKER_VIVANTS.forEach((v) => expect(stickerVivantOf(stickerVivantTemplateId(v))).toBe(v));
    expect(stickerVivantOf('vivant.inconnu')).toBeUndefined();
    expect(stickerVivantOf('mee.instant-soleil')).toBeUndefined();
    expect(stickerVivantOf(undefined)).toBeUndefined();
    expect(stickerVivantOf(null)).toBeUndefined();
  });

  it('ce qui part : les données saisies et le fuseau ; jamais l’heure, que le lecteur lit', () => {
    expect(stickerVivantSlots(horloge(), { heure: '18:42', lieu: ' Tokyo ', texte: '', meteo: 'Pluie' }, 'Asia/Tokyo')).toEqual({
      lieu: 'Tokyo',
      [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Asia/Tokyo',
    });
    expect(stickerVivantSlots(horloge(), { texte: 'Tard' }, '  ')).toEqual({ texte: 'Tard' });
  });

  it('une valeur trop longue se coupe à la longueur que le dessin loge', () => {
    const shown = stickerVivantSlots(horloge(), { texte: 'x'.repeat(STICKER_VIVANT_MAX_LENGTH + 10) }).texte ?? '';
    expect(shown.length).toBe(STICKER_VIVANT_MAX_LENGTH);
    expect(shown.endsWith('…')).toBe(true);
  });
});

describe('l’horloge vivante lit l’heure du fuseau de l’expéditeur', () => {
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

describe('le miroir Swift dit les mêmes stickers vivants et le même plafond', () => {
  const read = (path: string) => readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers', path), 'utf8');
  const swift = read('StickerVivant.swift');

  it('le plafond de données d’un Instant', () => {
    expect(read('StickerInstantTab.swift')).toContain(`public static let maxData = ${STICKER_INSTANT_MAX_DATA}`);
  });

  it('le préfixe, l’emplacement du fuseau et la longueur', () => {
    expect(swift).toContain('public static let prefix = "vivant."');
    expect(swift).toContain(`public static let timeZoneSlot = "${STICKER_VIVANT_TIME_ZONE_SLOT}"`);
    expect(swift).toContain(`public static let maxLength = ${STICKER_VIVANT_MAX_LENGTH}`);
  });

  it('chaque sticker, avec son onglet, ses données, sa donnée vivante et son repli, dans le même ordre', () => {
    const declared = [...swift.matchAll(/^\s*case (\w+)$/gm)].map((match) => match[1]);
    expect(declared).toEqual(STICKER_VIVANTS.map((v) => v.id));
    STICKER_VIVANTS.forEach((v) => {
      const line = `.${v.id}: Spec(tab: .${v.tab}, data: [${v.data.map((d) => `.${d}`).join(', ')}], live: .${v.live}, emoji: "${v.emoji}")`;
      expect(swift, v.id).toContain(line);
    });
  });
});
