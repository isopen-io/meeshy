/**
 * #26930 — la reprise de l'ancienne base ne doit plus créer de communauté
 * inactive sans date de fermeture.
 *
 * `transformCommunity` recopiait `isActive: doc.isActive !== false` sans jamais
 * poser `deletedAt`. Or toute la passerelle décide de l'ouverture d'une
 * communauté sur `deletedAt === null` : une communauté héritée inactive
 * naissait donc ouverte et servie active. Une communauté inactive héritée doit
 * recevoir une date de fermeture — la borne haute `updatedAt`, puis
 * `createdAt`, puis l'instant de la reprise — et une communauté active (ou
 * sans `isActive`) doit recevoir `deletedAt: null`.
 *
 * L'import est dynamique et `process.exit` est neutralisé le temps de
 * l'import : tant que le module lance `migrate()` à l'import, l'import doit
 * pouvoir se terminer sans quitter le processus de test. Une fois la garde
 * `require.main === module` posée, cette neutralisation est inerte et le
 * premier témoin ci-dessous passe.
 *
 * @jest-environment node
 */

import { describe, it, expect, beforeAll, jest } from '@jest/globals';
import { ObjectId } from 'mongodb';

interface LegacyCommunityInput {
  readonly _id: ObjectId;
  readonly name: string;
  readonly identifier: string;
  readonly description?: string;
  readonly avatar?: string;
  readonly banner?: string;
  readonly isPublic?: boolean;
  readonly isActive?: boolean;
  readonly createdBy: ObjectId;
  readonly createdAt?: Date;
  readonly updatedAt?: Date;
}

interface TransformedCommunity {
  readonly id: string;
  readonly name: string;
  readonly identifier: string;
  readonly description: string | null;
  readonly avatar: string | null;
  readonly banner: string | null;
  readonly isPublic: boolean;
  readonly isActive: boolean;
  readonly deletedAt: Date | null;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

type TransformCommunity = (doc: LegacyCommunityInput) => TransformedCommunity;

let transformCommunity: TransformCommunity | undefined;
let exitCallsDuringImport = -1;

beforeAll(async () => {
  const originalExit = process.exit;
  const exitSpy = jest.fn();
  const originalDatabaseUrl = process.env.DATABASE_URL;
  process.exit = exitSpy as unknown as typeof process.exit;
  // Sans DATABASE_URL, `migrate()` échoue immédiatement au lieu de tenter
  // une connexion MongoDB pendant l'import.
  delete process.env.DATABASE_URL;
  try {
    const loaded = (await import('../../../migrations/migrate-from-legacy')) as unknown as {
      readonly transformCommunity?: unknown;
    };
    transformCommunity = loaded.transformCommunity as TransformCommunity | undefined;
    // Laisser les promesses déclenchées à l'import se terminer avant de
    // restaurer `process.exit`.
    await new Promise((resolve) => setTimeout(resolve, 10));
    exitCallsDuringImport = exitSpy.mock.calls.length;
  } finally {
    process.exit = originalExit;
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  }
});

const COMMUNITY_ID = '64b0f0f0f0f0f0f0f0f0f001';
const CREATOR_ID = '64b0f0f0f0f0f0f0f0f0f002';
const CREATED_AT = new Date('2026-01-05T09:30:00.000Z');
const UPDATED_AT = new Date('2026-02-10T14:15:00.000Z');

const doc = (overrides: Readonly<Partial<LegacyCommunityInput>> = {}): LegacyCommunityInput => ({
  _id: new ObjectId(COMMUNITY_ID),
  name: 'Communauté héritée',
  identifier: 'communaute-heritee',
  createdBy: new ObjectId(CREATOR_ID),
  ...overrides,
});

const callTransform = (input: LegacyCommunityInput): TransformedCommunity => {
  expect(typeof transformCommunity).toBe('function');
  return (transformCommunity as TransformCommunity)(input);
};

describe('#26930 — transformCommunity de la reprise legacy', () => {
  it('l’import du module ne lance pas migrate()', () => {
    expect(exitCallsDuringImport).toBe(0);
  });

  it('exporte transformCommunity', () => {
    expect(typeof transformCommunity).toBe('function');
  });

  it('une communauté inactive avec updatedAt reçoit deletedAt égal à updatedAt, borne haute prioritaire sur createdAt', () => {
    const result = callTransform(doc({ isActive: false, createdAt: CREATED_AT, updatedAt: UPDATED_AT }));

    expect(result.isActive).toBe(false);
    expect(result.deletedAt).toBeInstanceOf(Date);
    expect(result.deletedAt?.getTime()).toBe(UPDATED_AT.getTime());
  });

  it('une communauté inactive sans updatedAt reçoit deletedAt égal à createdAt', () => {
    const result = callTransform(doc({ isActive: false, createdAt: CREATED_AT }));

    expect(result.isActive).toBe(false);
    expect(result.deletedAt).toBeInstanceOf(Date);
    expect(result.deletedAt?.getTime()).toBe(CREATED_AT.getTime());
  });

  it('une communauté inactive sans aucune date reçoit deletedAt à l’instant de la reprise, jamais null ni absent', () => {
    const before = Date.now();
    const result = callTransform(doc({ isActive: false }));
    const after = Date.now();

    expect(result.isActive).toBe(false);
    expect(result.deletedAt).toBeInstanceOf(Date);
    expect(result.deletedAt).not.toBeNull();
    expect((result.deletedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
    expect((result.deletedAt as Date).getTime()).toBeLessThanOrEqual(after);
  });

  it('une communauté explicitement active reçoit deletedAt: null', () => {
    const result = callTransform(doc({ isActive: true, createdAt: CREATED_AT, updatedAt: UPDATED_AT }));

    expect(result.isActive).toBe(true);
    expect(result.deletedAt).toBeNull();
  });

  it('une communauté sans isActive est active et reçoit deletedAt: null', () => {
    const result = callTransform(doc({ createdAt: CREATED_AT, updatedAt: UPDATED_AT }));

    expect(result.isActive).toBe(true);
    expect(result.deletedAt).toBeNull();
  });

  it('les champs non concernés sont inchangés pour une communauté inactive datée', () => {
    const result = callTransform(
      doc({
        isActive: false,
        isPublic: false,
        description: 'Description héritée',
        avatar: 'https://example.com/avatar.png',
        banner: 'https://example.com/banner.png',
        createdAt: CREATED_AT,
        updatedAt: UPDATED_AT,
      }),
    );

    expect(result).toEqual({
      id: COMMUNITY_ID,
      name: 'Communauté héritée',
      identifier: 'communaute-heritee',
      description: 'Description héritée',
      avatar: 'https://example.com/avatar.png',
      banner: 'https://example.com/banner.png',
      isPublic: false,
      isActive: false,
      deletedAt: UPDATED_AT,
      createdBy: CREATOR_ID,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
  });

  it('les champs non concernés sont inchangés pour une communauté active', () => {
    const result = callTransform(doc({ isActive: true, createdAt: CREATED_AT, updatedAt: UPDATED_AT }));

    expect(result).toEqual({
      id: COMMUNITY_ID,
      name: 'Communauté héritée',
      identifier: 'communaute-heritee',
      description: null,
      avatar: null,
      banner: null,
      isPublic: true,
      isActive: true,
      deletedAt: null,
      createdBy: CREATOR_ID,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
  });
});
