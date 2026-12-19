/**
 * Suite de vecteurs de la mission personnelle « Pour toi » (#9539, #21268) — `drawPersonalMission`.
 *
 * `personal-mission.vectors.json` est le CONTRAT cross-plateforme : ce fichier (TS, la source de vérité) le
 * produit et le rejoue ; les miroirs `GamePersonalMission.swift` (MeeshySDK) et `GamePersonalMission.kt`
 * (`:core:model`) le rejouent par chemin relatif. Chaque cas donne l'ENTRÉE entière du tirage (dont le profil
 * et l'histogramme) et la sortie exacte — plage, gabarit, objectif, récompense — ou `null`. Sur divergence,
 * c'est le TS qui a raison : le miroir bouge, jamais le vecteur sans lui.
 *
 * Régénération voulue : `UPDATE_PERSONAL_MISSION_VECTORS=1 bunx vitest run __tests__/vectors/personal-mission.vectors.test.ts`.
 *
 * @see packages/shared/utils/game/personal-mission.ts
 * @see packages/shared/fixtures/reading-modes/personal-mission.vectors.json
 */

import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runVectors } from './harness.js';
import type { MissionProfile } from '../../utils/game/missions.js';
import { drawPersonalMission, type PersonalMissionInput } from '../../utils/game/personal-mission.js';

const FILE = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'fixtures', 'reading-modes', 'personal-mission.vectors.json');

const everything: MissionProfile['capabilities'] = ['contacts', 'active-conversations', 'communities', 'multilingual'];
const perDay = (n: number): MissionProfile => ({
  capabilities: everything,
  habits: {
    'content.text_message': n,
    'content.audio_message': n,
    'content.post': n,
    'content.story': n,
    'comment.text': n,
    'comment.audio': n,
    'tool.reaction': n,
    'tool.sticker': n,
    'tool.attachment': n,
  },
});
const hours = (at: Readonly<Record<number, number>>): number[] => Array.from({ length: 24 }, (_, h) => at[h] ?? 0);

const base: PersonalMissionInput = {
  userId: 'vector-user',
  dayKey: '2026-12-01',
  level: 12,
  flameDays: 3,
  nowMinute: 5 * 60,
  activeHours: null,
  usage: {},
  multilingual: false,
};
const plan = (label: string, over: Partial<PersonalMissionInput>): { readonly label: string; readonly input: PersonalMissionInput } => ({
  label,
  input: { ...base, ...over },
});

const PLAN = [
  plan('sans profil ni histogramme, tiré à 5 h : un des douze débuts, 3 h, calibrage du jour', {}),
  plan('sans profil, autre compte', { userId: 'vector-other' }),
  plan('sans profil, autre jour', { dayKey: '2026-12-02' }),
  plan('noctambule tiré à 20 h 30 : 20 h ⇒ 23 h', { nowMinute: 20 * 60 + 30, activeHours: hours({ 22: 80 }) }),
  plan('tiré à 19 h 30 : seul le soir reste', { nowMinute: 19 * 60 + 30 }),
  plan('tiré à 22 h pile : la plage de 20 h tient encore une heure', { nowMinute: 22 * 60 }),
  plan('tiré à 22 h 01 : plus rien ne tient', { nowMinute: 22 * 60 + 1 }),
  plan('tiré à 22 h 30 : rien', { nowMinute: 22 * 60 + 30 }),
  plan('un geste par jour, difficile : un plancher de 1, objectif 1', { level: 45, multilingual: true, profile: perDay(1) }),
  plan('un geste par jour, facile', { level: 6, profile: perDay(1) }),
  plan('très actif à 18 h, difficile : objectif tenu par la plage', {
    level: 45,
    multilingual: true,
    activeHours: hours({ 18: 50, 19: 4 }),
    profile: perDay(60),
  }),
  plan('très actif à 18 h, moyen', { level: 20, activeHours: hours({ 18: 50, 19: 4 }), profile: perDay(60), usage: { 'axis:content.story': 30 } }),
  plan('profil sans histogramme : 3 h sur 15 de la journée', { level: 45, profile: perDay(20) }),
  plan('rien ne tient : le plus facile du tirage, à son plancher', {
    level: 45,
    profile: { capabilities: ['contacts', 'active-conversations'], habits: {} },
    excludedSignals: ['axis:comment.audio'],
  }),
];

const evaluate = (input: PersonalMissionInput): unknown => JSON.parse(JSON.stringify(drawPersonalMission(input))) as unknown;

const render = (): string =>
  `${JSON.stringify(
    PLAN.map((entry) => ({ _label: entry.label, input: entry.input, expected: evaluate(entry.input) })),
    null,
    2,
  )}\n`;

if (process.env.UPDATE_PERSONAL_MISSION_VECTORS === '1') writeFileSync(FILE, render());

runVectors<PersonalMissionInput, unknown>('personal-mission', evaluate);

describe('personal-mission.vectors.json ne diverge pas de la loi', () => {
  it('est exactement ce que la loi produit', () => {
    expect(JSON.parse(readFileSync(FILE, 'utf-8'))).toEqual(JSON.parse(render()));
  });
});
