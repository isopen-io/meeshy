/**
 * La mission PERSONNELLE du jour (#9539) : une mission par compte et par jour, tirée sur ses usages réels,
 * ses langues et son niveau, avec une plage de trois heures (matin, midi ou soir) dans SES heures habituelles — sans que ces heures
 * sortent jamais de la loi (seule la plage tirée est servie).
 */

import { describe, it, expect } from 'vitest';
import { MISSION_TEMPLATES, type MissionProfile } from '../../utils/game/missions.js';
import {
  PERSONAL_ACTIVITIES,
  PERSONAL_MISSION_SLOT,
  PERSONAL_DEFAULT_WINDOW_SHARE,
  PERSONAL_WINDOW_MINUTES,
  PERSONAL_WINDOW_SLOTS,
  PERSONAL_WINDOW_START_HOURS,
  activeHoursHistogram,
  personalWindowShare,
  drawPersonalMission,
  isPersonalMissionOpen,
  personalMissionActivity,
  personalMissionState,
  personalWindowStillFits,
  type PersonalMissionInput,
} from '../../utils/game/personal-mission.js';
import { personalMissionPhrase } from '../../utils/game/personal-mission-copy.js';
import { NOTIFICATION_LANGUAGES } from '../../utils/notification-strings.js';

const input = (over: Partial<PersonalMissionInput> = {}): PersonalMissionInput => ({
  userId: 'user-1',
  dayKey: '2026-10-06',
  level: 12,
  flameDays: 3,
  nowMinute: 6 * 60,
  activeHours: null,
  usage: {},
  multilingual: false,
  ...over,
});

const evening = (): number[] => Array.from({ length: 24 }, (_, h) => (h === 18 || h === 19 ? 40 : 0));

describe('la mission personnelle', () => {
  it('occupe l’emplacement 3, à côté des trois missions du jour', () => {
    expect(PERSONAL_MISSION_SLOT).toBe(3);
    expect(PERSONAL_WINDOW_MINUTES).toBe(180);
  });

  it('est déterministe : mêmes entrées, même mission et même plage', () => {
    expect(drawPersonalMission(input())).toEqual(drawPersonalMission(input()));
  });

  it('change d’un compte à l’autre et d’un jour à l’autre', () => {
    const draws = ['a', 'b', 'c', 'd', 'e', 'f'].map((userId) => JSON.stringify(drawPersonalMission(input({ userId }))));
    expect(new Set(draws).size).toBeGreaterThan(1);
    const days = ['2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10'].map((dayKey) =>
      JSON.stringify(drawPersonalMission(input({ dayKey }))),
    );
    expect(new Set(days).size).toBeGreaterThan(1);
  });

  it('tire une plage de trois heures, qui commence à une heure pleine du matin, du midi ou du soir', () => {
    const allowed = [6, 7, 8, 9, 11, 12, 13, 14, 17, 18, 19, 20];
    const seen = new Set<number>();
    for (let i = 0; i < 400; i += 1) {
      const draw = drawPersonalMission(input({ userId: `w${i}`, dayKey: `2026-10-${String(1 + (i % 28)).padStart(2, '0')}`, nowMinute: 5 * 60 }))!;
      expect(draw.endMinute - draw.startMinute).toBe(180);
      expect(draw.startMinute % 60).toBe(0);
      expect(allowed).toContain(draw.startMinute / 60);
      seen.add(draw.startMinute / 60);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual(allowed);
  });

  it('annonce ses trois créneaux et ses douze débuts', () => {
    expect(PERSONAL_WINDOW_SLOTS).toEqual([
      { firstStartHour: 6, lastStartHour: 9 },
      { firstStartHour: 11, lastStartHour: 14 },
      { firstStartHour: 17, lastStartHour: 20 },
    ]);
    expect(PERSONAL_WINDOW_START_HOURS).toEqual([6, 7, 8, 9, 11, 12, 13, 14, 17, 18, 19, 20]);
  });

  it('finit à 23 h quand elle commence à 20 h', () => {
    const lateOwl = Array.from({ length: 24 }, (_, h) => (h === 22 ? 80 : 0));
    const draw = drawPersonalMission(input({ activeHours: lateOwl, nowMinute: 20 * 60 + 30 }))!;
    expect(draw.startMinute).toBe(20 * 60);
    expect(draw.endMinute).toBe(23 * 60);
  });

  it('à 19 h 30, seul le créneau du soir reste', () => {
    for (let i = 0; i < 60; i += 1) {
      const draw = drawPersonalMission(input({ userId: `s${i}`, nowMinute: 19 * 60 + 30 }))!;
      expect([18, 19, 20]).toContain(draw.startMinute / 60);
    }
  });

  it('place la plage dans les heures habituelles du compte', () => {
    const starts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'].map(
      (userId) => drawPersonalMission(input({ userId, activeHours: evening() }))!.startMinute / 60,
    );
    expect(starts.filter((h) => h >= 17 && h <= 19).length).toBeGreaterThanOrEqual(8);
  });

  it('ne retient pas une plage déjà trop avancée : il reste au moins une heure, sinon rien', () => {
    const late = drawPersonalMission(input({ nowMinute: 21 * 60 + 30 }))!;
    expect(late.startMinute).toBe(20 * 60);
    expect(late.endMinute - (21 * 60 + 30)).toBeGreaterThanOrEqual(60);
    expect(drawPersonalMission(input({ nowMinute: 22 * 60 + 30 }))).toBeNull();
  });

  it('dit AVANT le tirage si une plage tient encore : même verdict que le tirage, minute par minute', () => {
    for (const nowMinute of [0, 5 * 60, 10 * 60 + 30, 15 * 60 + 30, 20 * 60 + 30, 22 * 60, 22 * 60 + 1, 23 * 60 + 59]) {
      expect(personalWindowStillFits(nowMinute)).toBe(drawPersonalMission(input({ nowMinute })) !== null);
    }
    expect(personalWindowStillFits(22 * 60)).toBe(true);
    expect(personalWindowStillFits(22 * 60 + 1)).toBe(false);
  });

  it('suit le niveau : facile sous le 10, moyenne sous le 30, difficile ensuite', () => {
    expect(drawPersonalMission(input({ level: 6 }))!.mission.difficulty).toBe('easy');
    expect(drawPersonalMission(input({ level: 20 }))!.mission.difficulty).toBe('medium');
    expect(drawPersonalMission(input({ level: 45 }))!.mission.difficulty).toBe('hard');
  });

  it('adosse l’objectif et la récompense aux lois des missions du jour', () => {
    const draw = drawPersonalMission(input({ level: 20, flameDays: 0 }))!;
    const template = MISSION_TEMPLATES.find((t) => t.key === draw.mission.templateKey)!;
    expect(draw.mission.target).toBeGreaterThanOrEqual(template.baseTarget);
    expect(draw.mission.reward).toBeGreaterThan(0);
    expect(draw.mission.glory).toBe(0);
  });

  it('préfère ce que le compte fait déjà', () => {
    const picks = Array.from({ length: 40 }, (_, i) =>
      drawPersonalMission(input({ userId: `u${i}`, level: 6, usage: { 'axis:content.audio_message': 400 } }))!.mission.templateKey,
    );
    expect(picks.filter((key) => key === 'send-voice').length).toBeGreaterThan(14);
  });

  it('ne propose une mission de langue qu’à un compte qui en parle plusieurs', () => {
    const solo = Array.from({ length: 60 }, (_, i) => drawPersonalMission(input({ userId: `s${i}`, level: 20 }))!.mission.prism);
    expect(solo.some(Boolean)).toBe(false);
    const polyglot = Array.from({ length: 60 }, (_, i) =>
      drawPersonalMission(input({ userId: `p${i}`, level: 20, multilingual: true }))!.mission.prism,
    );
    expect(polyglot.some(Boolean)).toBe(true);
  });

  it('ne tire jamais un gabarit hors de portée du profil (#9635)', () => {
    const nobody = { capabilities: [], habits: {} };
    for (let i = 0; i < 90; i += 1) {
      const draw = drawPersonalMission(input({ userId: `n${i}`, level: [6, 20, 45][i % 3]!, multilingual: true, profile: nobody }))!;
      const template = MISSION_TEMPLATES.find((t) => t.key === draw.mission.templateKey)!;
      expect({ key: template.key, requires: template.requires ?? [] }).toEqual({ key: template.key, requires: [] });
    }
  });

  it('ne reprend jamais le signal d’une mission du jour', () => {
    for (let i = 0; i < 30; i += 1) {
      const draw = drawPersonalMission(input({ userId: `x${i}`, level: 6, excludedSignals: ['axis:tool.reaction', 'axis:content.audio_message'] }))!;
      expect(['axis:tool.reaction', 'axis:content.audio_message']).not.toContain(draw.mission.signal);
    }
  });

  it('nomme une activité pour chaque gabarit qu’elle peut tirer, et chaque activité a sa phrase en huit langues', () => {
    for (let i = 0; i < 60; i += 1) {
      const draw = drawPersonalMission(input({ userId: `k${i}`, level: [6, 20, 45][i % 3]!, multilingual: true }))!;
      expect(PERSONAL_ACTIVITIES).toContain(personalMissionActivity(draw.mission.templateKey));
    }
    for (const lang of NOTIFICATION_LANGUAGES) {
      for (const activity of PERSONAL_ACTIVITIES) expect(personalMissionPhrase(lang, activity).length).toBeGreaterThan(3);
    }
    expect(personalMissionPhrase('xx', 'react')).toBe(personalMissionPhrase('en', 'react'));
  });
});

describe('la mission personnelle est réalisable AVANT d’être choisie (#21268)', () => {
  const everything: MissionProfile['capabilities'] = ['contacts', 'active-conversations', 'communities', 'multilingual'];
  const habitsAll = (perDay: number): MissionProfile['habits'] => ({
    'content.text_message': perDay,
    'content.audio_message': perDay,
    'content.post': perDay,
    'content.story': perDay,
    'comment.text': perDay,
    'comment.audio': perDay,
    'tool.reaction': perDay,
    'tool.sticker': perDay,
    'tool.attachment': perDay,
  });
  const profileOf = (perDay: number): MissionProfile => ({ capabilities: everything, habits: habitsAll(perDay) });
  const minOf = (key: string): number => MISSION_TEMPLATES.find((t) => t.key === key)!.minTarget;

  it('rapporte l’habitude à la part de l’activité qui tombe dans les trois heures de la plage', () => {
    const hours = Array.from({ length: 24 }, (_, h) => (h === 18 ? 30 : h === 9 ? 10 : 0));
    expect(personalWindowShare(hours, 17 * 60)).toBeCloseTo(30 / 40);
    expect(personalWindowShare(hours, 7 * 60)).toBeCloseTo(10 / 40);
    expect(personalWindowShare(hours, 11 * 60)).toBe(0);
  });

  it('sans histogramme lisible, une plage vaut trois heures sur quinze de journée active', () => {
    expect(PERSONAL_DEFAULT_WINDOW_SHARE).toBeCloseTo(3 / 15);
    expect(personalWindowShare(null, 17 * 60)).toBeCloseTo(3 / 15);
    expect(personalWindowShare(Array.from({ length: 24 }, () => 0), 17 * 60)).toBeCloseTo(3 / 15);
  });

  it('un compte qui fait un geste par jour ne reçoit jamais un gabarit dont le minimum dépasse un', () => {
    for (let i = 0; i < 120; i += 1) {
      const draw = drawPersonalMission(input({ userId: `one${i}`, level: [6, 20, 45][i % 3]!, multilingual: true, profile: profileOf(1) }))!;
      expect({ key: draw.mission.templateKey, min: minOf(draw.mission.templateKey) }).toEqual({ key: draw.mission.templateKey, min: 1 });
      expect(draw.mission.target).toBe(1);
    }
  });

  it('un compte très actif à 18 h obtient un objectif que sa plage tient', () => {
    const evenings = Array.from({ length: 24 }, (_, h) => (h === 18 ? 50 : h === 9 ? 10 : 2));
    const total = evenings.reduce((a, b) => a + b, 0);
    for (let i = 0; i < 90; i += 1) {
      const profile = profileOf(60);
      const draw = drawPersonalMission(input({ userId: `busy${i}`, level: [6, 20, 45][i % 3]!, activeHours: evenings, profile, multilingual: true }))!;
      const template = MISSION_TEMPLATES.find((t) => t.key === draw.mission.templateKey)!;
      const share = [0, 1, 2].reduce((sum, k) => sum + evenings[draw.startMinute / 60 + k]!, 0) / total;
      const perDay = template.habit === undefined ? 0 : (profile.habits[template.habit.operation] ?? 0) * (template.habit.ratio ?? 1);
      expect(draw.mission.target).toBeLessThanOrEqual(Math.max(template.minTarget, Math.floor(perDay * share + 1e-9)));
      expect(draw.mission.target).toBeGreaterThanOrEqual(template.minTarget);
    }
  });

  it('tire un objectif borné par la plage, jamais au-delà de ce que le jour seul aurait demandé', () => {
    const flat = Array.from({ length: 24 }, (_, h) => (h >= 8 && h <= 22 ? 4 : 0));
    for (let i = 0; i < 60; i += 1) {
      const withWindow = drawPersonalMission(input({ userId: `flat${i}`, level: 45, activeHours: flat, profile: profileOf(40) }))!;
      const template = MISSION_TEMPLATES.find((t) => t.key === withWindow.mission.templateKey)!;
      expect(withWindow.mission.target).toBeLessThanOrEqual(template.maxTarget);
      expect(withWindow.mission.target).toBeGreaterThanOrEqual(template.minTarget);
    }
  });

  it('sans gabarit tenable, retombe sur le plus facile du tirage, à son minimum', () => {
    const silent: MissionProfile = { capabilities: ['contacts', 'active-conversations'], habits: {} };
    const hard = drawPersonalMission(input({ userId: 'quiet', level: 45, profile: silent, excludedSignals: ['axis:comment.audio'] }))!;
    const template = MISSION_TEMPLATES.find((t) => t.key === hard.mission.templateKey)!;
    expect(hard.mission.target).toBe(template.minTarget);
    expect(template.minTarget).toBe(2);
    expect(['reply-conversations-wide', 'publish-posts']).toContain(template.key);
  });

  it('garde le déterminisme : la plage d’abord, puis la mission parmi celles qui y tiennent', () => {
    const a = drawPersonalMission(input({ userId: 'det', level: 45, profile: profileOf(3), activeHours: evening() }));
    const b = drawPersonalMission(input({ userId: 'det', level: 45, profile: profileOf(3), activeHours: evening() }));
    expect(a).toEqual(b);
  });
});

describe('l’état de la mission personnelle', () => {
  const startsAt = new Date('2026-10-06T16:00:00.000Z');
  const endsAt = new Date('2026-10-06T19:00:00.000Z');
  const at = (iso: string, completedAt: Date | null = null) => personalMissionState({ startsAt, endsAt, completedAt, now: new Date(iso) });

  it('est à venir, en cours, puis manquée', () => {
    expect(at('2026-10-06T15:59:59.000Z')).toBe('upcoming');
    expect(at('2026-10-06T16:00:00.000Z')).toBe('active');
    expect(at('2026-10-06T18:59:59.000Z')).toBe('active');
    expect(at('2026-10-06T19:00:00.000Z')).toBe('missed');
  });

  it('est réussie dès qu’elle est faite, quelle que soit l’heure', () => {
    expect(at('2026-10-06T17:00:00.000Z', new Date('2026-10-06T16:30:00.000Z'))).toBe('completed');
    expect(at('2026-10-07T09:00:00.000Z', new Date('2026-10-06T16:30:00.000Z'))).toBe('completed');
  });

  it('n’est réalisable que dans sa plage : début inclus, fin exclue', () => {
    const open = (iso: string) => isPersonalMissionOpen({ startsAt, endsAt, now: new Date(iso) });
    expect(open('2026-10-06T15:59:59.999Z')).toBe(false);
    expect(open('2026-10-06T16:00:00.000Z')).toBe(true);
    expect(open('2026-10-06T18:59:59.999Z')).toBe(true);
    expect(open('2026-10-06T19:00:00.000Z')).toBe(false);
  });
});

describe('l’histogramme des heures habituelles', () => {
  it('compte une activité par heure locale, sur 24 cases', () => {
    const histogram = activeHoursHistogram([18 * 60 + 5, 18 * 60 + 40, 7 * 60]);
    expect(histogram).toHaveLength(24);
    expect(histogram[18]).toBe(2);
    expect(histogram[7]).toBe(1);
    expect(histogram.reduce((a, b) => a + b, 0)).toBe(3);
  });

  it('ignore une minute hors de la journée', () => {
    expect(activeHoursHistogram([-1, 1440, Number.NaN]).reduce((a, b) => a + b, 0)).toBe(0);
  });
});
