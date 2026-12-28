import { describe, it, expect } from '@jest/globals';
import { createLoginRateLimiter } from '../rate-limiter';
import { loginIdentifierKey, readLoginIdentifier } from '../login-identifier';

const keyFor = (body: Record<string, unknown>) => createLoginRateLimiter().keyFor({ ip: '203.0.113.42', body } as never);
const bucketOf = (username: string) => keyFor({ username });

/** Relevé sur un MongoDB réel : chacune de ces écritures trouve le même compte à la connexion. */
const PHONE_FORMS = [
  '+33612345678', '0612345678', '06 12 34 56 78', '06.12.34.56.78', '06-12-34-56-78', '0-612345678', '0.612345678', '0(6)12345678', '(06)12345678',
  '0 612345678', '33612345678', '612345678', '0033612345678', '+33 (0)6 12 34 56 78', '06\u00A012345678', ' 0612345678 ', '+33 6 12 34 56 78\n',
];
const USERNAME_FORMS = ['test-kilo', 'TEST-KILO', 'Test-Kilo', '  test-kilo', 'test-kilo\u00A0', '\uFEFFtest-kilo', 'te\u017Ft-kilo', 'test-\u212Ailo'];
const EMAIL_FORMS = ['awa+meeshy@example.com', 'AWA+Meeshy@Example.COM', ' awa+meeshy@example.com ', 'awa+mee\u017Fhy@example.com'];

describe('un identifiant de connexion a UN compteur, quelle que soit son écriture', () => {
  it.each([['numéro', PHONE_FORMS], ['pseudo', USERNAME_FORMS], ['adresse', EMAIL_FORMS]])('%s : toutes les écritures partagent le même', (_label, forms) => {
    expect(new Set(forms.map(bucketOf)).size).toBe(1);
  });

  it('deux comptes n’en partagent aucun, même s’ils commencent par les mêmes lettres', () => {
    const accounts = ['test-kilo', 'test-lima', 'test', '0612345678', '0612345679', 'awa+meeshy@example.com', 'awa@example.com'];
    expect(new Set(accounts.map(bucketOf)).size).toBe(accounts.length);
  });

  it('`email` et `username` comptent ensemble ; une autre adresse IP compte à part', () => {
    expect(keyFor({ email: 'awa@example.com' })).toBe(bucketOf('awa@example.com'));
    expect(createLoginRateLimiter().keyFor({ ip: '203.0.113.43', body: { username: 'test-kilo' } } as never)).not.toBe(bucketOf('test-kilo'));
  });

  it('la clé ne dit ni l’adresse, ni le numéro, ni le pseudo', () => {
    const keys = ['awa@example.com', '0612345678', 'test-kilo'].map(bucketOf).join(' ');
    expect(keys).not.toMatch(/awa|example|612345|kilo/i);
  });
});

describe('readLoginIdentifier — ce que la connexion cherche', () => {
  it('lit un numéro en E.164 et garde le texte tapé', () => {
    expect(readLoginIdentifier(' 06 12 34 56 78 ')).toEqual({ text: '06 12 34 56 78', phoneNumber: '+33612345678' });
  });

  it.each(['test-kilo', 'awa@example.com', ''])('« %s » n’est pas un numéro : aucun numéro à chercher, surtout pas un numéro vide', (raw) => {
    expect(readLoginIdentifier(raw).phoneNumber).toBeNull();
  });

  it('un pseudo fait de chiffres garde une clé stable', () => {
    expect(loginIdentifierKey('12345')).toBe(loginIdentifierKey(' 12345 '));
  });
});
