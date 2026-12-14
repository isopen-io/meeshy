import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { STICKER_INSTANT_FIELDS, STICKER_INSTANT_MAX_DATA, STICKER_INSTANT_TABS } from '../types/sticker-instant-tabs';
import {
  STICKER_LIVE_CLOCK_DATA,
  STICKER_LIVE_DATA,
  STICKER_LIVE_FOLLOWED_DATA,
  STICKER_LIVE_TARGET_SLOT,
  STICKER_LIVE_SLOT,
  STICKER_VIVANT_MAX_LENGTH,
  STICKER_VIVANT_TIME_ZONE_SLOT,
  STICKER_VIVANTS,
  stickerLiveOf,
  stickerLiveFollowing,
  stickerLiveRefreshed,
  stickerLiveTargetOf,
  stickerLiveTargetSlots,
  stickerLiveSlots,
  stickerVivantClock,
  stickerVivantHands,
  stickerVivantLivable,
  stickerVivantOf,
  stickerVivantSlots,
  stickerVivantTemplateId,
} from '../types/sticker-vivant';

const vivant = (id: string) => {
  const found = STICKER_VIVANTS.find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`sticker vivant inconnu : ${id}`);
  return found;
};
const horloge = () => vivant('horloge');

describe('les dessins d’Instants (#23432)', () => {
  it('un sticker Instant porte au plus trois données', () => {
    expect(STICKER_INSTANT_MAX_DATA).toBe(3);
  });

  it('chaque dessin porte au plus trois données, toutes distinctes et connues', () => {
    STICKER_VIVANTS.forEach((v) => {
      expect(v.data.length, v.id).toBeLessThanOrEqual(STICKER_INSTANT_MAX_DATA);
      expect(new Set(v.data).size, v.id).toBe(v.data.length);
      v.data.forEach((datum) => expect(STICKER_INSTANT_FIELDS, v.id).toContain(datum));
    });
  });

  it('chaque onglet des Instants sert au moins un sticker vivant', () => {
    STICKER_INSTANT_TABS.forEach((tab) => expect(STICKER_VIVANTS.some((v) => v.tab === tab), tab).toBe(true));
  });

  it('un dessin PEUT vivre s’il porte une donnée de l’horloge — l’heure, la date ou la saison (#23810)', () => {
    const livable = STICKER_VIVANTS.filter((v) => stickerVivantLivable(v) !== undefined).map((v) => v.id);
    expect(livable).toEqual(['horloge', 'flip', 'reveil', 'neon', 'ciel', 'calendrier', 'billet', 'epingle', 'polaroid', 'pile', 'route', 'bulle']);
    expect(stickerVivantLivable(vivant('meteo'))).toBeUndefined();
  });

  it('la pile et la route vivent par ce que l’expéditeur partage en direct (#23813, #23815)', () => {
    expect(stickerVivantLivable(vivant('pile'))).toBe('batterie');
    expect(stickerVivantLivable(vivant('route'))).toBe('distance');
    expect(stickerVivantSlots(vivant('route'), { distance: '12 km', lieu: 'Lyon' }, { timeZone: 'Europe/Paris' }))
      .toEqual({ distance: '12 km', lieu: 'Lyon', [STICKER_LIVE_SLOT]: 'distance' });
  });

  it('la donnée qui porte le marqueur est élue par la priorité du direct, pas par l’ordre du dessin', () => {
    expect(vivant('calendrier').data[0]).toBe('date');
    expect(stickerVivantLivable(vivant('calendrier'))).toBe('heure');
    expect(stickerVivantLivable(vivant('epingle'))).toBe('date');
  });

  it('le ciel montre le moment de la journée, l’heure et le lieu, et vit par l’heure (#23811)', () => {
    expect(vivant('ciel')).toEqual({ id: 'ciel', tab: 'heure', data: ['moment', 'heure', 'lieu'], emoji: '🌅' });
    expect(stickerVivantLivable(vivant('ciel'))).toBe('heure');
    expect(stickerVivantSlots(vivant('ciel'), { moment: 'Soir', heure: '19:30', lieu: 'Dakar' }, { timeZone: 'Africa/Dakar' })).toEqual({
      moment: 'Soir', heure: '19:30', lieu: 'Dakar', [STICKER_LIVE_SLOT]: 'heure', [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Africa/Dakar',
    });
  });

  it('le tensiomètre écrit la suite des mesures saisies, dans l’onglet des niveaux, et part toujours figé (#23816)', () => {
    expect(vivant('tension')).toEqual({ id: 'tension', tab: 'niveau', data: ['tension', 'texte'], emoji: '🩺' });
    expect(stickerVivantLivable(vivant('tension'))).toBeUndefined();
    expect(stickerVivantSlots(vivant('tension'), { tension: ' 120/80 118/79 ', texte: 'Ce matin' }, { timeZone: 'Europe/Paris' }))
      .toEqual({ tension: '120/80 118/79', texte: 'Ce matin' });
  });

  it('un templateId « vivant.<id> » désigne son dessin, et rien d’autre n’en désigne', () => {
    STICKER_VIVANTS.forEach((v) => expect(stickerVivantOf(stickerVivantTemplateId(v))).toBe(v));
    expect(stickerVivantOf('vivant.inconnu')).toBeUndefined();
    expect(stickerVivantOf('mee.instant-soleil')).toBeUndefined();
    expect(stickerVivantOf(undefined)).toBeUndefined();
    expect(stickerVivantOf(null)).toBeUndefined();
  });

  it('FIGÉ, un dessin envoie ses données montrées, l’heure comprise, sans marqueur ni fuseau', () => {
    expect(stickerVivantSlots(horloge(), { heure: '18:42', lieu: ' Tokyo ', texte: '', meteo: 'Pluie' })).toEqual({ heure: '18:42', lieu: 'Tokyo' });
    expect(stickerVivantSlots(vivant('epingle'), { lieu: ' Lyon ', date: '', texte: 'On y est', batterie: '80 %' })).toEqual({ lieu: 'Lyon', texte: 'On y est' });
  });

  it('EN DIRECT, c’est l’expéditeur qui le décide : le marqueur et son fuseau s’ajoutent, l’heure saisie part en repli', () => {
    expect(stickerVivantSlots(vivant('calendrier'), { date: '11 déc.', heure: '18:42' }, { timeZone: 'Asia/Tokyo' })).toEqual({
      date: '11 déc.', heure: '18:42', [STICKER_LIVE_SLOT]: 'heure', [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Asia/Tokyo',
    });
    expect(stickerVivantSlots(horloge(), { texte: 'Tard' }, { timeZone: '  ' })).toEqual({ texte: 'Tard', [STICKER_LIVE_SLOT]: 'heure' });
  });

  it('un dessin qui ne peut pas vivre part figé, même envoyé en direct', () => {
    expect(stickerVivantSlots(vivant('meteo'), { meteo: 'Pluie' }, { timeZone: 'Asia/Tokyo' })).toEqual({ meteo: 'Pluie' });
  });

  it('une valeur trop longue se coupe à la longueur que le dessin loge', () => {
    const shown = stickerVivantSlots(horloge(), { texte: 'x'.repeat(STICKER_VIVANT_MAX_LENGTH + 10) }).texte ?? '';
    expect(shown.length).toBe(STICKER_VIVANT_MAX_LENGTH);
    expect(shown.endsWith('…')).toBe(true);
  });
});

describe('le direct est un choix de l’expéditeur, pour tout Instant', () => {
  it('les données de l’horloge vivent, l’heure d’abord (#23810), le moment de la journée en dernier (#23811)', () => {
    expect(STICKER_LIVE_CLOCK_DATA).toEqual(['heure', 'date', 'saison', 'moment']);
  });

  it('le marqueur nomme la donnée, et le fuseau suit toute donnée de l’horloge', () => {
    expect(stickerLiveSlots('heure', ' Europe/Paris ')).toEqual({ [STICKER_LIVE_SLOT]: 'heure', [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Europe/Paris' });
    expect(stickerLiveSlots('date', 'Asia/Tokyo')).toEqual({ [STICKER_LIVE_SLOT]: 'date', [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Asia/Tokyo' });
    expect(stickerLiveSlots('saison', 'Australia/Sydney')).toEqual({ [STICKER_LIVE_SLOT]: 'saison', [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Australia/Sydney' });
    expect(stickerLiveSlots('moment', 'Africa/Dakar')).toEqual({ [STICKER_LIVE_SLOT]: 'moment', [STICKER_VIVANT_TIME_ZONE_SLOT]: 'Africa/Dakar' });
    expect(stickerLiveSlots('heure')).toEqual({ [STICKER_LIVE_SLOT]: 'heure' });
    expect(stickerLiveSlots('lieu', 'Europe/Paris')).toEqual({});
  });

  it('une donnée suivie porte le marqueur sans le fuseau : elle se lit chez l’expéditeur, pas à son heure', () => {
    expect(STICKER_LIVE_DATA).toEqual([...STICKER_LIVE_CLOCK_DATA, 'distance', 'batterie']);
    expect(stickerLiveSlots('distance', 'Europe/Paris')).toEqual({ [STICKER_LIVE_SLOT]: 'distance' });
    expect(stickerLiveSlots('lieu', 'Europe/Paris')).toEqual({});
    expect(stickerLiveSlots('batterie', 'Europe/Paris')).toEqual({ [STICKER_LIVE_SLOT]: 'batterie' });
    expect(stickerLiveOf({ batterie: '45 %', vivant: 'batterie' })).toEqual({ datum: 'batterie' });
  });

  it('le lecteur suit la distance et la batterie, jamais le lieu que l’expéditeur a écrit', () => {
    expect(STICKER_LIVE_FOLLOWED_DATA).toEqual(['distance', 'batterie']);
    expect(stickerLiveFollowing(['distance', 'lieu', 'texte'])).toEqual(['distance']);
    expect(stickerLiveFollowing(['lieu', 'date', 'texte'])).toEqual([]);
    expect(stickerLiveFollowing(['heure', 'texte'])).toEqual([]);
    expect(stickerLiveRefreshed(['lieu', 'date', 'batterie'])).toEqual(['date']);
  });

  it('la destination d’une route en direct voyage à quatre décimales, et se relit', () => {
    expect(stickerLiveTargetSlots({ latitude: 45.764043, longitude: 4.835659 })).toEqual({ [STICKER_LIVE_TARGET_SLOT]: '45.7640,4.8357' });
    expect(stickerLiveTargetOf({ cible: ' 45.7640 , 4.8357 ' })).toEqual({ latitude: 45.764, longitude: 4.8357 });
    expect(stickerLiveTargetOf({ cible: '45,,4' })).toBeNull();
    expect(stickerLiveTargetSlots({ latitude: 91, longitude: 0 })).toEqual({});
    expect(stickerLiveTargetOf({ cible: '91,0' })).toBeNull();
    expect(stickerLiveTargetOf({ cible: '45.7' })).toBeNull();
    expect(stickerLiveTargetOf({ cible: 'a,b' })).toBeNull();
    expect(stickerLiveTargetOf({ cible: ',4' })).toBeNull();
    expect(stickerLiveTargetOf(undefined)).toBeNull();
  });

  it('le lecteur réécrit TOUTES les données de l’horloge que l’Instant porte, dans l’ordre de l’Instant', () => {
    expect(stickerLiveRefreshed(['date', 'heure', 'texte'])).toEqual(['date', 'heure']);
    expect(stickerLiveRefreshed(['saison', 'date', 'lieu'])).toEqual(['saison', 'date']);
    expect(stickerLiveRefreshed(['moment', 'heure', 'lieu'])).toEqual(['moment', 'heure']);
    expect(stickerLiveRefreshed(['meteo', 'temperature', 'lieu'])).toEqual([]);
  });

  it('le lecteur lit le direct dans les emplacements reçus, quelle que soit la famille', () => {
    expect(stickerLiveOf({ time: '18:42', message: 'Hey', vivant: 'heure', fuseau: 'Asia/Tokyo' })).toEqual({ datum: 'heure', timeZone: 'Asia/Tokyo' });
    expect(stickerLiveOf({ vivant: 'heure' })).toEqual({ datum: 'heure' });
    expect(stickerLiveOf({ date: '13 déc.', vivant: 'date', fuseau: 'Asia/Tokyo' })).toEqual({ datum: 'date', timeZone: 'Asia/Tokyo' });
    expect(stickerLiveOf({ moment: 'Soir', vivant: 'moment' })).toEqual({ datum: 'moment' });
  });

  it('sans marqueur, ou avec une donnée que ce lecteur ne sait pas faire vivre, le sticker est figé', () => {
    expect(stickerLiveOf({ heure: '18:42', fuseau: 'Asia/Tokyo' })).toBeNull();
    expect(stickerLiveOf({ vivant: 'meteo' })).toBeNull();
    expect(stickerLiveOf(undefined)).toBeNull();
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

describe('le miroir Swift dit les mêmes stickers vivants et le même plafond', () => {
  const read = (path: string) => readFileSync(join(__dirname, '../../MeeshySDK/Sources/MeeshySDK/Stickers', path), 'utf8');
  const swift = read('StickerVivant.swift');

  it('le plafond de données d’un Instant', () => {
    expect(read('StickerInstantTab.swift')).toContain(`public static let maxData = ${STICKER_INSTANT_MAX_DATA}`);
  });

  it('le préfixe, le marqueur du direct, ses données, l’emplacement du fuseau et la longueur', () => {
    expect(swift).toContain('public static let prefix = "vivant."');
    expect(swift).toContain(`public static let slot = "${STICKER_LIVE_SLOT}"`);
    expect(swift).toContain(`public static let data: [StickerInstantData] = [${STICKER_LIVE_DATA.map((d) => `.${d}`).join(', ')}]`);
    expect(swift).toContain(`public static let clock: [StickerInstantData] = [${STICKER_LIVE_CLOCK_DATA.map((d) => `.${d}`).join(', ')}]`);
    expect(swift).toContain(`public static let followed: [StickerInstantData] = [${STICKER_LIVE_FOLLOWED_DATA.map((d) => `.${d}`).join(', ')}]`);
    expect(read('StickerSenderState.swift')).toContain(`public static let slot = "${STICKER_LIVE_TARGET_SLOT}"`);
    expect(swift).toContain(`public static let timeZoneSlot = "${STICKER_VIVANT_TIME_ZONE_SLOT}"`);
    expect(swift).toContain(`public static let maxLength = ${STICKER_VIVANT_MAX_LENGTH}`);
    expect(swift).toContain('public var livable: StickerInstantData? { StickerLive.data.first { data.contains($0) } }');
    expect(swift).toContain('public static func refreshed(in data: [StickerInstantData]) -> [StickerInstantData]');
  });

  it('chaque dessin, avec son onglet, ses données et son repli, dans le même ordre', () => {
    const body = swift.slice(0, swift.indexOf('public struct StickerLive'));
    const declared = [...body.matchAll(/^\s*case (\w+)$/gm)].map((match) => match[1]);
    expect(declared).toEqual(STICKER_VIVANTS.map((v) => v.id));
    STICKER_VIVANTS.forEach((v) => {
      const line = `.${v.id}: Spec(tab: .${v.tab}, data: [${v.data.map((d) => `.${d}`).join(', ')}], emoji: "${v.emoji}")`;
      expect(swift, v.id).toContain(line);
    });
  });
});
