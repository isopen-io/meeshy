/**
 * Une borne HAUTE (`lt`, `lte`) sur une colonne nullable dit ce qu'elle fait de `null` (#26469).
 *
 * MongoDB range `null` avant toute valeur : `{ expiresAt: { lt: now } }` apparie
 * « n'expire jamais » avec « échu ». La forme juste est
 * `{ expiresAt: { not: null, lt: now } }`. Quand ce cliquet tombe : ajouter
 * `not: null`, ou une ligne à l'inventaire qui dit pourquoi `null` est sans effet.
 */
import { join } from 'path';
import { describe, it, expect } from '@jest/globals';
import { columnsByModel, nakedUpperBoundsIn, sweepNakedUpperBounds, SCHEMA_PATH } from './helpers/upper-bound-on-nullable-sweep';

const NULL_IS_HARMLESS: Readonly<Record<string, string>> = {
  'jobs/retention-sweep.ts · lastLoginAt': 'efface l’adresse d’une connexion : sans date, elle doit partir aussi',
  'services/auth/session-activity.ts · lastActivityAt': 'interroge UserSession, où la colonne est requise',
  'services/retention/retention-bounds.ts · lastActivityAt': 'interroge UserSession, où la colonne est requise',
  'services/retention/retention-bounds.ts · expiresAt': 'interroge UserSession, où la colonne est requise',
  'services/game/StarFragments.ts · chestClaimedAt': '`chestFragment: true` et la date se posent et s’effacent ensemble',
  'services/kernel/kernel-sweep.ts · depositExpiresAt': '`null` n’est écrit qu’en passant à DEPOSITED, et la requête exige PENDING',
  'services/messaging/quoteCascade.ts · ephemeralExpiresAt': 'aucun chemin n’écrit `null` : la colonne est absente ou datée',
};

const SCHEMA = columnsByModel(`
model Link {
  id        String    @id
  expiresAt DateTime?
}
model Session {
  id        String   @id
  expiresAt DateTime
}
`);
const found = (source: string) => nakedUpperBoundsIn('x.ts', source, SCHEMA).length;

describe('le balayage', () => {
  it('relève la borne nue, sur un modèle connu comme inconnu', () => {
    expect(found('prisma.link.deleteMany({ where: { expiresAt: { lt: now } } })')).toBe(1);
    expect(found('const where = { expiresAt: { lte: now } };')).toBe(1);
  });

  it('une ÉCRITURE de `null` à côté n’excuse pas la borne', () => {
    expect(found('prisma.link.updateMany({ where: { expiresAt: { lte: now } }, data: { expiresAt: null } })')).toBe(1);
    expect(found('prisma.link.updateMany({ where: { expiresAt: { lte: now } }, data: { n: 0, expiresAt: null } })')).toBe(1);
  });

  it('se tait quand `null` est exclu, voulu, ou impossible', () => {
    expect(found('prisma.link.deleteMany({ where: { expiresAt: { not: null, lt: now } } })')).toBe(0);
    expect(found('prisma.link.findMany({ where: { AND: [{ expiresAt: { not: null } }, { expiresAt: { lt: now } }] } })')).toBe(0);
    expect(found('prisma.link.findMany({ where: { OR: [{ expiresAt: null }, { expiresAt: { lt: now } }] } })')).toBe(0);
    expect(found('prisma.link.findMany({ where: { expiresAt: { gte: from, lt: to } } })')).toBe(0);
    expect(found('prisma.session.deleteMany({ where: { expiresAt: { lt: now } } })')).toBe(0);
    expect(found('// `{ expiresAt: { lt: now } }` efface trop\n')).toBe(0);
  });
});

describe('la passerelle', () => {
  const sweep = sweepNakedUpperBounds(join(__dirname, '..'), SCHEMA_PATH);

  it('est réellement lue', () => {
    expect(sweep.filesScanned).toBeGreaterThan(1500);
  });

  it('ne compare aucune colonne nullable sans dire le sort de `null`', () => {
    const keys = [...new Set(sweep.sites.map((site) => `${site.file} · ${site.field}`))].sort();
    expect(keys).toEqual(Object.keys(NULL_IS_HARMLESS).sort());
  });
});
