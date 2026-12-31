/**
 * Revue « incomplete redaction registry » — **l'adresse, l'agent et le lieu
 * d'un événement de sécurité ne se servent au titulaire QUE si l'acteur EST le
 * titulaire**, et ce classement est FERMÉ par défaut : un type nouveau ou non
 * classé est masqué.
 *
 * Le témoin balaie le CODE de la passerelle : tout type d'événement qu'un
 * producteur écrit doit figurer au registre. Un producteur neuf qui oublie de
 * se classer fait tomber ce témoin — il ne sert jamais une trace par défaut.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  SECURITY_EVENT_ACTORS,
  forAccountHolder, forVaultJournal,
  forAdministration,
} from '../../../services/auth/security-event-view';

const SRC = resolve(__dirname, '../../..');

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return entry === '__tests__' ? [] : sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });

const producedEventTypes = (): Set<string> => {
  const files = sourceFiles(SRC).map((path) => readFileSync(path, 'utf8'));
  const all = files.join('\n');
  const constants = new Map([...all.matchAll(/export const ([A-Z_]+_EVENT)\s*=\s*'([A-Z0-9_]+)'/g)].map((m) => [m[1], m[2]]));
  const found = new Set<string>();
  for (const text of files) {
    for (const m of text.matchAll(/eventType:\s*'([A-Z0-9_]+)'/g)) found.add(m[1]);
    for (const m of text.matchAll(/eventType:\s*([A-Z_]+_EVENT)\b/g)) {
      const value = constants.get(m[1]);
      if (value) found.add(value);
    }
    for (const m of text.matchAll(/logSecurityEvent\(\s*(?:[^,()'"]+,\s*){0,2}'([A-Z][A-Z0-9_]+)'/g)) found.add(m[1]);
  }
  return found;
};

describe('le registre des acteurs couvre TOUT ce que le code produit', () => {
  it('le balayage voit bien les producteurs (un balayage vide serait vert à tort)', () => {
    const produced = producedEventTypes();
    expect(produced.size).toBeGreaterThanOrEqual(35);
    for (const known of ['MAGIC_LINK_LOGIN_SUCCESS', 'PHONE_TRANSFER_INITIATED', 'EMAIL_RELEASED_BY_CLAIM', 'SESSION_TRUSTED', 'ACCOUNT_UNLOCKED']) {
      expect(produced).toContain(known);
    }
  });

  it('chaque type produit est classé', () => {
    const unclassified = [...producedEventTypes()].filter((type) => !(type in SECURITY_EVENT_ACTORS)).sort();
    expect(unclassified).toEqual([]);
  });
});

const event = (eventType: string) => ({
  eventType,
  ipAddress: '198.51.100.9',
  userAgent: 'Agent/1.0',
  geoLocation: 'Lyon, France',
  deviceFingerprint: 'fp',
});

describe('forAccountHolder — fermé par défaut', () => {
  it('sert la trace d’un événement dont l’acteur est le titulaire', () => {
    expect(forAccountHolder(event('MAGIC_LINK_LOGIN_SUCCESS'))).toMatchObject({ ipAddress: '198.51.100.9', geoLocation: 'Lyon, France' });
  });

  it.each(['PHONE_TRANSFER_INITIATED', 'PASSWORD_RESET_REQUEST', 'TWO_FA_FAILED', 'EMAIL_RELEASED_BY_CLAIM', 'UN_TYPE_JAMAIS_VU'])(
    '%s : ni adresse, ni agent, ni lieu, ni empreinte',
    (type) => {
      expect(forAccountHolder(event(type))).toMatchObject({ ipAddress: null, userAgent: null, geoLocation: null, deviceFingerprint: null });
    },
  );
});

describe('forAdministration', () => {
  it('l’administration voit la trace d’une tentative non prouvée (enquête de sécurité)', () => {
    expect(forAdministration(event('PASSWORD_RESET_REQUEST'))).toMatchObject({ ipAddress: '198.51.100.9' });
  });

  it.each(['PHONE_TRANSFER_INITIATED', 'EMAIL_RELEASED_BY_CLAIM', 'UN_TYPE_JAMAIS_VU'])(
    '%s : la trace d’un AUTRE compte, ou d’un type non classé, est masquée',
    (type) => {
      expect(forAdministration(event(type))).toMatchObject({ ipAddress: null, geoLocation: null });
    },
  );

  it('l’ancienne adresse retenue pendant une attente ne se lit pas, le reste de l’événement si', () => {
    const replaced = { ...event('EMAIL_REPLACED'), metadata: { proof: 'seniority', recoveryHeld: true, emailBeforeHold: 'ana@example.org' } };
    expect(forAdministration(replaced)).toMatchObject({ ipAddress: '198.51.100.9', metadata: { proof: 'seniority', recoveryHeld: true } });
    [forAdministration, forAccountHolder, forVaultJournal].forEach((view) => {
      expect(JSON.stringify(view(replaced))).not.toContain('ana@example.org');
    });
  });
});

/**
 * #21562 — LE COFFRE MY KERNEL. Le registre classe l'ACTEUR, jamais le SUJET :
 * un essai raté et une pause CONCERNENT le titulaire et sont l'œuvre de qui a
 * essayé. Lui servir cette trace lui livrerait l'adresse d'un tiers.
 */
describe('coffre My Kernel — l’acteur, jamais le sujet', () => {
  it.each(['KERNEL_UNLOCKED', 'KERNEL_CODE_CHANGED', 'KERNEL_CATEGORY_CODE_CHANGED', 'KERNEL_DEPOSIT_SETTING_CHANGED', 'KERNEL_DESTROYED_BY_OWNER'])(
    '%s : la preuve est faite, le titulaire voit sa trace',
    (type) => {
      expect(forAccountHolder(event(type))).toMatchObject({ ipAddress: '198.51.100.9', geoLocation: 'Lyon, France' });
    },
  );

  it.each(['KERNEL_CREATED', 'KERNEL_UNLOCK_FAILED', 'KERNEL_UNLOCK_INTERRUPTED', 'KERNEL_LOCKED', 'KERNEL_DESTROY_PASSWORD_BLOCKED', 'KERNEL_DESTROYED'])(
    '%s : masqué au titulaire — la trace est celle de qui a essayé',
    (type) => {
      expect(forAccountHolder(event(type))).toMatchObject({ ipAddress: null, userAgent: null, geoLocation: null, deviceFingerprint: null });
    },
  );

  it.each(['KERNEL_CREATED', 'KERNEL_UNLOCK_FAILED', 'KERNEL_UNLOCK_INTERRUPTED', 'KERNEL_LOCKED', 'KERNEL_DESTROY_PASSWORD_BLOCKED', 'KERNEL_DESTROYED'])(
    '%s : servi à l’administration — c’est ce qu’une enquête cherche',
    (type) => {
      expect(forAdministration(event(type))).toMatchObject({ ipAddress: '198.51.100.9' });
    },
  );
});

describe('le journal du Kernel (#21621)', () => {
  const line = (eventType: string) => ({ eventType, ipAddress: '203.0.113.7', userAgent: 'x', geoLocation: 'Lyon, France' });

  it('montre au propriétaire la trace d\'une tentative, jamais celle d\'un type non classé', () => {
    expect(forVaultJournal(line('KERNEL_UNLOCK_FAILED')).geoLocation).toBe('Lyon, France');
    expect(forAccountHolder(line('KERNEL_UNLOCK_FAILED')).geoLocation).toBeNull();
    expect(forVaultJournal(line('TYPE_INCONNU'))).toMatchObject({ geoLocation: null, userAgent: null, ipAddress: null });
  });
});
