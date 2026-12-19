/**
 * #21220 — chaque nouvelle session ouverte prévient le titulaire par e-mail.
 *
 * Décision porteur du 2026-12-01 (#21192) : l'e-mail « Nouvelle connexion »
 * part à CHAQUE session créée — appareil connu ou non, compte connecté ou non —
 * et une rafale se regroupe sous un seuil de 5 minutes par compte, propre à cet
 * e-mail. Ces témoins gardent l'EFFET (l'e-mail est-il envoyé, et que dit-il ?).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { verifyRevokeAllLinkToken } from '../revoke-all-link-token';
import { addressProofIsLogin, sendNewSessionEmail, type NewSessionEmailDeps } from '../new-session-email';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn(() => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() })) },
}));

type Envoi = {
  to: string;
  name: string;
  language?: string;
  deviceName: string | null;
  deviceOS: string | null;
  appOrBrowser: string | null;
  location: string | null;
  ip: string | null;
  loginTime: Date;
  timezone: string | null;
  revokeAllUrl: string;
};

const MAINTENANT = new Date('2026-12-01T09:30:00Z');

const titulaire = (extra: Record<string, unknown> = {}) => ({
  email: 'marie@example.com',
  username: 'marie',
  systemLanguage: 'de',
  regionalLanguage: null,
  customDestinationLanguage: null,
  deviceLocale: null,
  ...extra,
});

/** Un seuil RÉEL en mémoire : `setnx` ne rend vrai qu'à la première écriture d'une clé. */
function seuilMemoire(prerempli: readonly string[] = []) {
  const cles = new Set<string>(prerempli);
  return {
    cles,
    setnx: jest.fn(async (key: string, _value: string, _ttl?: number) => {
      if (cles.has(key)) return false;
      cles.add(key);
      return true;
    }),
    del: jest.fn(async (key: string) => {
      cles.delete(key);
    }),
  };
}

function monde(options: { user?: unknown; envoi?: () => Promise<unknown>; seuil?: ReturnType<typeof seuilMemoire> } = {}) {
  const sendLoginAlertEmail = jest.fn(async (_data: Envoi) => (options.envoi ? options.envoi() : { success: true }));
  const findUnique = jest.fn(async (_args: unknown) => (options.user === undefined ? titulaire() : options.user));
  const seuil = options.seuil ?? seuilMemoire();
  const deps: NewSessionEmailDeps = {
    users: { findUnique },
    email: { sendLoginAlertEmail },
    throttle: seuil,
    jwtSecret: 'secret-de-test',
    now: () => MAINTENANT,
  };
  return { deps, sendLoginAlertEmail, findUnique, seuil };
}

const session = (extra: Record<string, unknown> = {}) => ({
  userId: 'u-1',
  loginMethod: 'password' as const,
  deviceInfo: { type: 'mobile', vendor: 'Apple', model: 'iPhone 15', os: 'iOS', osVersion: '26.1', browser: 'Meeshy', browserVersion: '2.0' },
  ipAddress: '176.187.76.108',
  geoData: { country: 'FR', countryName: 'France', city: 'Lyon', location: 'Lyon, France', timezone: 'Europe/Paris' },
  ...extra,
});

describe("sendNewSessionEmail — toute session ouverte envoie l'e-mail", () => {
  it.each(['password', 'two_factor', 'magic_link', 'email_verification', 'oauth'] as const)(
    'une session ouverte par %s envoie l’e-mail au titulaire',
    async (loginMethod) => {
      const { deps, sendLoginAlertEmail } = monde();

      await sendNewSessionEmail(deps, session({ loginMethod }));

      expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
      expect(sendLoginAlertEmail.mock.calls[0]![0].to).toBe('marie@example.com');
    }
  );

  it("l'e-mail dit l'appareil, le lieu attesté, l'heure et porte le lien de révocation globale", async () => {
    const { deps, sendLoginAlertEmail } = monde();

    await sendNewSessionEmail(deps, session());

    const envoi = sendLoginAlertEmail.mock.calls[0]![0];
    expect(envoi.deviceName).toBe('Apple iPhone 15');
    expect(envoi.deviceOS).toBe('iOS 26.1');
    expect(envoi.appOrBrowser).toBe('Meeshy 2.0');
    expect(envoi.location).toBe('Lyon, France');
    expect(envoi.ip).toBe('176.187.76.108');
    expect(envoi.loginTime).toEqual(MAINTENANT);
    expect(envoi.timezone).toBe('Europe/Paris');
    const lien = new URL(envoi.revokeAllUrl);
    expect(lien.pathname).toBe('/auth/revoke-sessions');
    const jeton = new URLSearchParams(lien.hash.slice(1)).get('token') ?? '';
    expect(verifyRevokeAllLinkToken(jeton, 'secret-de-test')).toEqual({ userId: 'u-1' });
  });

  it('le lieu se compose de la ville et du pays quand la passerelle ne l’a pas formaté', async () => {
    const { deps, sendLoginAlertEmail } = monde();

    await sendNewSessionEmail(deps, session({ geoData: { city: 'Berlin', countryName: 'Allemagne', timezone: null } }));

    expect(sendLoginAlertEmail.mock.calls[0]![0].location).toBe('Berlin, Allemagne');
  });

  it('un fuseau forgé ne tait pas l’e-mail : il part daté en UTC', async () => {
    const { deps, sendLoginAlertEmail } = monde();

    await sendNewSessionEmail(deps, session({ geoData: { country: 'DE', timezone: 'Foo/Bar' } }));

    expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(sendLoginAlertEmail.mock.calls[0]![0].timezone).toBe('UTC');
  });

  it('la langue est celle du destinataire, descendue par recipientLanguage', async () => {
    const { deps, sendLoginAlertEmail } = monde({ user: titulaire({ systemLanguage: null, regionalLanguage: 'es' }) });

    await sendNewSessionEmail(deps, session());

    expect(sendLoginAlertEmail.mock.calls[0]![0].language).toBe('es');
  });

  it("l'inscription n'envoie AUCUN e-mail de connexion", async () => {
    const { deps, sendLoginAlertEmail, seuil } = monde();

    const verdict = await sendNewSessionEmail(deps, session({ loginMethod: 'registration' }));

    expect(verdict).toBe('inscription');
    expect(sendLoginAlertEmail).not.toHaveBeenCalled();
    expect(seuil.setnx).not.toHaveBeenCalled();
  });

  it('un compte sans adresse ne consomme pas le seuil', async () => {
    const { deps, sendLoginAlertEmail, seuil } = monde({ user: titulaire({ email: null }) });

    await sendNewSessionEmail(deps, session());

    expect(sendLoginAlertEmail).not.toHaveBeenCalled();
    expect(seuil.setnx).not.toHaveBeenCalled();
  });
});

describe('la rafale se regroupe, sans faire taire une autre alerte de sécurité', () => {
  it('deux connexions en une minute ⇒ un seul e-mail', async () => {
    const seuil = seuilMemoire();
    const premier = monde({ seuil });
    const second = monde({ seuil });

    await sendNewSessionEmail(premier.deps, session());
    await sendNewSessionEmail(second.deps, session());

    expect(premier.sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(second.sendLoginAlertEmail).not.toHaveBeenCalled();
  });

  it('le seuil vaut 5 minutes, par compte', async () => {
    const { deps, seuil } = monde();

    await sendNewSessionEmail(deps, session());

    expect(seuil.setnx).toHaveBeenCalledWith(expect.stringContaining('u-1'), expect.any(String), 300);
  });

  it('deux comptes ne partagent pas le seuil', async () => {
    const seuil = seuilMemoire();
    const a = monde({ seuil });
    const b = monde({ seuil });

    await sendNewSessionEmail(a.deps, session({ userId: 'u-1' }));
    await sendNewSessionEmail(b.deps, session({ userId: 'u-2' }));

    expect(a.sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(b.sendLoginAlertEmail).toHaveBeenCalledTimes(1);
  });

  it("le seuil de l'e-mail de session n'est PAS celui des alertes de sécurité", async () => {
    const seuil = seuilMemoire(['notif:email:throttle:security:u-1']);
    const { deps, sendLoginAlertEmail } = monde({ seuil });

    await sendNewSessionEmail(deps, session());

    expect(sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect([...seuil.cles].filter((k) => k.startsWith('notif:email:throttle:'))).toEqual(['notif:email:throttle:security:u-1']);
  });
});

describe('audit #21220 — ce que le seuil ne doit pas taire', () => {
  it("une connexion d'un AUTRE contexte dans la fenêtre envoie son propre e-mail (C1)", async () => {
    const seuil = seuilMemoire();
    const titulaireConnecte = monde({ seuil });
    const voleur = monde({ seuil });

    await sendNewSessionEmail(titulaireConnecte.deps, session());
    await sendNewSessionEmail(voleur.deps, session({
      ipAddress: '45.13.12.9',
      deviceInfo: { type: 'desktop', os: 'Windows', browser: 'Chrome' },
    }));

    expect(titulaireConnecte.sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(voleur.sendLoginAlertEmail).toHaveBeenCalledTimes(1);
    expect(voleur.sendLoginAlertEmail.mock.calls[0]![0].ip).toBe('45.13.12.9');
  });

  it('un envoi refusé par le fournisseur rend la fenêtre : la connexion suivante prévient (C3)', async () => {
    const seuil = seuilMemoire();
    const refuse = monde({ seuil, envoi: async () => ({ success: false, error: 'provider down' }) });
    const suivant = monde({ seuil });

    await expect(sendNewSessionEmail(refuse.deps, session())).resolves.toBe('echec');
    await sendNewSessionEmail(suivant.deps, session());

    expect(suivant.sendLoginAlertEmail).toHaveBeenCalledTimes(1);
  });

  it('un envoi qui lève rend la fenêtre aussi', async () => {
    const seuil = seuilMemoire();
    const casse = monde({ seuil, envoi: async () => { throw new Error('SMTP'); } });

    await sendNewSessionEmail(casse.deps, session());

    expect(seuil.cles.size).toBe(0);
  });

  it("le modèle déclaré par l'appareil n'emporte ni lien ni domaine dans l'e-mail (C4)", async () => {
    const { deps, sendLoginAlertEmail } = monde();

    await sendNewSessionEmail(deps, session({
      deviceInfo: { vendor: 'Apple', model: 'iPhone16,1 — https://evil.co/securite', os: 'iOS' },
    }));

    const nom = sendLoginAlertEmail.mock.calls[0]![0].deviceName ?? '';
    expect(nom).toContain('iPhone16,1');
    expect(nom).not.toMatch(/[.:\/]/);
  });
});

describe('addressProofIsLogin — la preuve d’adresse est une connexion, sauf à la fin d’une inscription (C2)', () => {
  const now = new Date('2026-12-01T12:00:00Z');

  it('une adresse déjà prouvée : connexion', () => {
    expect(addressProofIsLogin({ alreadyVerified: true, accountCreatedAt: now, now })).toBe(true);
  });

  it('première preuve d’un compte créé il y a une heure : fin d’inscription', () => {
    expect(addressProofIsLogin({ alreadyVerified: false, accountCreatedAt: new Date(now.getTime() - 3600_000), now })).toBe(false);
  });

  it('première preuve d’un compte ancien (porte proven-password) : connexion', () => {
    expect(addressProofIsLogin({ alreadyVerified: false, accountCreatedAt: new Date('2025-01-01T00:00:00Z'), now })).toBe(true);
  });

  it('date de création inconnue : on prévient plutôt que de taire', () => {
    expect(addressProofIsLogin({ alreadyVerified: false, accountCreatedAt: null, now })).toBe(true);
  });
});

describe("l'envoi ne fait jamais échouer la connexion", () => {
  it('un envoi qui échoue se résout sans lever', async () => {
    const { deps } = monde({ envoi: async () => { throw new Error('SMTP indisponible'); } });

    await expect(sendNewSessionEmail(deps, session())).resolves.toBe('echec');
  });

  it('une lecture du compte qui échoue se résout sans lever', async () => {
    const { deps } = monde();
    const casse: NewSessionEmailDeps = { ...deps, users: { findUnique: async () => { throw new Error('Mongo'); } } };

    await expect(sendNewSessionEmail(casse, session())).resolves.toBe('echec');
  });

  it('sans service d’e-mail, rien ne part et rien ne lève', async () => {
    const { deps } = monde();

    await expect(sendNewSessionEmail({ ...deps, email: undefined }, session())).resolves.toBe('indisponible');
  });
});
