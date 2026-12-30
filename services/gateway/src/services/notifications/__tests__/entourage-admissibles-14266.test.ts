/**
 * #14266 — la coupe à `FANOUT_ROW_CAP` ne compte que des destinataires
 * ADMISSIBLES : vivants, non bloqués, admis par la loi, non « muets ».
 * La coupe a lieu APRÈS le blocage et la loi, toujours sur la fenêtre
 * bornée de lecture (`LIVING_READ_WINDOW`). Avant ce lot, 500 vivants
 * bloqués ou refusés par la loi déplaçaient un admissible situé derrière
 * eux dans la fenêtre.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { CIRCLE_NOTIFY_KEYS } from '@meeshy/shared/utils/relation-levels';

jest.mock('../../../utils/logger', () => require('../../../__tests__/helpers/notification-service-doubles').makeLoggerModule());
jest.mock('../../../utils/logger-enhanced', () =>
  require('../../../__tests__/helpers/notification-service-doubles').makeLoggerEnhancedModule()
);

import { resolveEntourage, type EntourageDb } from '../fanout/entourage';
import { FANOUT_ROW_CAP } from '../fanout/row-cap';
import {
  AUTEUR, SANG, SANG_BLOQUE, PROCHE, AMI, CONNAISSANCE, CO_MEMBRE,
  monde, type Link, type World,
} from '../../../__tests__/helpers/circle-world';

const KEY = CIRCLE_NOTIFY_KEYS[0];

const ids = (prefix: string, n: number): string[] =>
  Array.from({ length: n }, (_, i) => `${prefix}${String(i).padStart(23, '0')}`);

const sangLinks = (list: readonly string[]): Link[] => list.map((id): Link => [AUTEUR, id, 'BLOOD']);

const entourage = (world: World) =>
  resolveEntourage(monde(world).prisma as unknown as EntourageDb, { ownerId: AUTEUR, key: KEY });

describe('la borne de l’entourage ne compte que des admissibles (#14266)', () => {
  it('500 Sang vivants bloqués par l’auteur ⇒ le Sang admissible derrière eux est prévenu, sans troncature', async () => {
    const bloques = ids('7', FANOUT_ROW_CAP);
    const result = await entourage({
      extraLinks: sangLinks(bloques),
      blocks: { [AUTEUR]: [...bloques, SANG_BLOQUE] },
      settings: { [AUTEUR]: { [KEY]: 'BLOOD' } },
    });
    expect(result).toEqual({ ids: [SANG], truncated: false });
  });

  it('500 Sang vivants qui bloquent l’auteur ⇒ même témoin, blocage lu dans l’autre sens', async () => {
    const bloqueurs = ids('8', FANOUT_ROW_CAP);
    const blocks: Record<string, readonly string[]> = {};
    bloqueurs.forEach((id) => {
      blocks[id] = [AUTEUR];
    });
    const result = await entourage({
      extraLinks: sangLinks(bloqueurs),
      blocks,
      settings: { [AUTEUR]: { [KEY]: 'BLOOD' } },
    });
    expect(result).toEqual({ ids: [SANG], truncated: false });
  });

  it('au cran Communauté, 500 Connaissances vivantes bloquées ⇒ le co-membre derrière elles est prévenu', async () => {
    const bloques = ids('7', FANOUT_ROW_CAP);
    const result = await entourage({
      extraLinks: bloques.map((id): Link => [AUTEUR, id, 'ACQUAINTANCE']),
      blocks: { [AUTEUR]: [...bloques, SANG_BLOQUE] },
      settings: { [AUTEUR]: { [KEY]: 'COMMUNITY' } },
    });
    expect(result).toEqual({ ids: [SANG, PROCHE, AMI, CONNAISSANCE, CO_MEMBRE], truncated: false });
  });

  it('500 suiveurs sans lien, refusés par la loi au plancher Connaissance ⇒ la suiveuse liée est prévenue, même au « Personne »', async () => {
    const sansLien = ids('8', FANOUT_ROW_CAP);
    const newsNotify: Record<string, Record<string, boolean>> = {};
    sansLien.forEach((id) => {
      newsNotify[id] = { [AUTEUR]: true };
    });
    newsNotify[CONNAISSANCE] = { [AUTEUR]: true };
    const result = await entourage({
      newsNotify,
      settings: { [AUTEUR]: { [KEY]: 'NOBODY' } },
    });
    expect(result).toEqual({ ids: [CONNAISSANCE], truncated: false });
  });

  it('500 bloqués devant 501 admissibles ⇒ exactement 500 émis, tronqué, aucun bloqué', async () => {
    const admissibles = ids('9', FANOUT_ROW_CAP + 1);
    const bloques = ids('7', FANOUT_ROW_CAP);
    const result = await entourage({
      // Les admissibles d’abord dans le monde : les bloqués, plus récents, sont lus avant eux.
      extraLinks: [...sangLinks(admissibles), ...sangLinks(bloques)],
      blocks: { [AUTEUR]: [...bloques, SANG_BLOQUE] },
      settings: { [AUTEUR]: { [KEY]: 'BLOOD' } },
    });
    expect(result.ids).toHaveLength(FANOUT_ROW_CAP);
    expect(result.truncated).toBe(true);
    expect(result.ids.filter((id) => bloques.includes(id))).toEqual([]);
    expect(result.ids.every((id) => admissibles.includes(id))).toBe(true);
  });

  it('1 001 bloqués avant tout admissible ⇒ la fenêtre reste bornée : rien n’est lu au-delà, troncature déclarée', async () => {
    const bloques = ids('7', 2 * FANOUT_ROW_CAP + 1);
    const result = await entourage({
      extraLinks: sangLinks(bloques),
      blocks: { [AUTEUR]: [...bloques, SANG_BLOQUE] },
      settings: { [AUTEUR]: { [KEY]: 'BLOOD' } },
    });
    expect(result).toEqual({ ids: [], truncated: true });
  });

  it('famille A : 500 Sang vivants « muets » (newsNotify false) ⇒ le Sang qui n’a pas tu l’auteur est prévenu', async () => {
    const muets = ids('7', FANOUT_ROW_CAP);
    const newsNotify: Record<string, Record<string, boolean>> = {};
    muets.forEach((id) => {
      newsNotify[id] = { [AUTEUR]: false };
    });
    const result = await entourage({
      extraLinks: sangLinks(muets),
      newsNotify,
      settings: { [AUTEUR]: { [KEY]: 'BLOOD' } },
    });
    expect(result).toEqual({ ids: [SANG], truncated: false });
  });

  it('exactement 500 admissibles, un bloqué devant eux ⇒ 500 émis et pas de troncature', async () => {
    const bloque = ids('7', 1);
    const admissibles = ids('9', FANOUT_ROW_CAP - 1);
    const result = await entourage({
      extraLinks: [...sangLinks(bloque), ...sangLinks(admissibles)],
      blocks: { [AUTEUR]: [...bloque, SANG_BLOQUE] },
      settings: { [AUTEUR]: { [KEY]: 'BLOOD' } },
    });
    expect(result.ids).toHaveLength(FANOUT_ROW_CAP);
    expect(result.truncated).toBe(false);
    expect(result.ids).toContain(SANG);
    expect(result.ids).not.toContain(bloque[0]);
  });

  it('une lecture d’admission en panne (muets illisibles) ⇒ personne, sans troncature', async () => {
    const result = await entourage({
      newsNotifyDown: true,
      settings: { [AUTEUR]: { [KEY]: 'BLOOD' } },
    });
    expect(result).toEqual({ ids: [], truncated: false });
  });
});
