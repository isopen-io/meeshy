/**
 * Remplacer un contact vérifié (#26844) : ce que la loi rend sans base réelle.
 * Le parcours entier est joué par `contact-replacement.mongo.test.ts`.
 */
import { describe, expect, it, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { isContactRecoveryHeld, markPendingSecret, readPendingSecret } from '../../../../services/auth/contact-replacement';
import { contactReplacementText } from '../../../../services/auth/contact-replacement-texts';
import { getAlertTypeLabel, type SupportedLanguage } from '../../../../services/email/translations';

const LANGUAGES: readonly SupportedLanguage[] = ['fr', 'en', 'es', 'pt', 'it', 'de'];
const CHANNELS = ['email', 'phone'] as const;
const KINDS = ['replaced', 'added', 'team'] as const;

type Reading = Parameters<typeof isContactRecoveryHeld>[0];
const reading = (findFirst: () => Promise<unknown>) => ({ securityEvent: { findFirst } }) as unknown as Reading;
const account = { userId: '507f1f77bcf86cd799439011', channel: 'email' } as const;

describe('l’attente d’un contact remplacé', () => {
  it('aucun remplacement récent : rien ne change', async () => {
    await expect(isContactRecoveryHeld(reading(async () => null), account)).resolves.toBe(false);
  });

  it('seul un remplacement qui le dit lève l’attente', async () => {
    await expect(isContactRecoveryHeld(reading(async () => ({ metadata: { recoveryHeld: false } })), account)).resolves.toBe(false);
    await expect(isContactRecoveryHeld(reading(async () => ({ metadata: { recoveryHeld: true } })), account)).resolves.toBe(true);
    await expect(isContactRecoveryHeld(reading(async () => ({ metadata: null })), account)).resolves.toBe(true);
  });

  it('une lecture en panne retient le contact', async () => {
    const down = reading(async () => { throw new Error('base indisponible'); });
    await expect(isContactRecoveryHeld(down, account)).resolves.toBe(true);
  });
});

describe('la preuve portée par une demande en attente', () => {
  const hash = 'a'.repeat(64);

  it('se relit telle qu’elle a été notée', () => {
    expect((['password', 'seniority', 'none'] as const).map((proof) => readPendingSecret(markPendingSecret(proof, hash))))
      .toEqual([{ proof: 'password', hash }, { proof: 'seniority', hash }, { proof: 'none', hash }]);
  });

  it('une demande posée sans marque n’en porte aucune', () => {
    expect(readPendingSecret(hash)).toEqual({ proof: 'none', hash });
    expect(readPendingSecret(null)).toEqual({ proof: 'none', hash: '' });
  });
});

describe('ce que la personne lit', () => {
  it.each(LANGUAGES)('%s : le refus, l’avis et l’en-tête de l’e-mail existent pour les deux contacts', (language) => {
    CHANNELS.forEach((channel) => {
      const text = contactReplacementText(language, channel);
      expect(text.tooRecent).toContain('48 h');
      expect(text.tooRecent).toContain('meeshy.me');
      KINDS.forEach((kind) => {
        expect(text[kind].notice).toContain('{value}');
        expect(getAlertTypeLabel(`${channel}_${kind}`, language)).toEqual(
          expect.objectContaining({ label: text[kind].title, isInfo: false }),
        );
      });
    });
    const titles = CHANNELS.flatMap((channel) => KINDS.map((kind) => contactReplacementText(language, channel)[kind].title));
    expect(new Set(titles).size).toBe(6);
    const { teamRemoved, checkUnavailable } = contactReplacementText(language, 'phone');
    expect(teamRemoved).toContain('security@meeshy.me');
    expect(checkUnavailable).not.toBe('');
  });

  it('une langue sans texte lit le français, comme les e-mails', () => {
    expect(contactReplacementText('ln', 'email')).toEqual(contactReplacementText('fr', 'email'));
  });
});
