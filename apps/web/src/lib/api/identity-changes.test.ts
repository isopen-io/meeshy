import { describe, expect, test } from 'bun:test';

import { scriptedGateway, scriptedTransport } from '@/test-support/scripted-transport';

import type { ApiResult } from './http';
import {
  changeUsername,
  identityFailureOf,
  initiateContactChange,
  loadContactChangeStatus,
  resendContactChange,
  verifyContactChange,
} from './identity-changes';

/**
 * LES PORTS D'IDENTITÉ (#6326) — `@identifiant` et contacts, avec preuve
 * de possession : `PATCH /users/me/username` et `POST /users/me/contact-changes`
 * exigent le mot de passe courant, la vérification rend le profil complet.
 * Les corps partis sont mesurés, jamais supposés ; les refus locaux ne partent
 * jamais ; les refus serveur sans code se lisent une fois, ici, en `{field, kind}`.
 */

const USERNAME = 'PATCH /api/v1/users/me/username';
const INITIATE = 'POST /api/v1/users/me/contact-changes';
const STATUS = 'GET /api/v1/users/me/contact-changes';
const VERIFY_PHONE = 'POST /api/v1/users/me/contact-changes/phone/verify';
const VERIFY_EMAIL = 'POST /api/v1/users/me/contact-changes/email/verify';
const RESEND_PHONE = 'POST /api/v1/users/me/contact-changes/phone/resend';
const RESEND_EMAIL = 'POST /api/v1/users/me/contact-changes/email/resend';

const wireUser = (overrides: Readonly<Record<string, unknown>> = {}) => ({
  id: 'u-ada',
  username: 'ada',
  email: 'ada@meeshy.example',
  firstName: 'Ada',
  lastName: 'Lovelace',
  displayName: 'Ada L.',
  bio: '',
  avatar: null,
  banner: null,
  phoneNumber: null,
  systemLanguage: 'fr',
  regionalLanguage: 'de',
  customDestinationLanguage: null,
  emailVerifiedAt: '2026-01-02T00:00:00.000Z',
  phoneVerifiedAt: null,
  createdAt: '2025-03-14T09:00:00.000Z',
  ...overrides,
});

describe('changeUsername — PATCH /users/me/username', () => {
  test('le nouveau pseudo et le mot de passe partent tels quels, le pseudo servi revient', async () => {
    const { deps, calls } = scriptedGateway({
      [USERNAME]: { ok: true, data: { username: 'ada-nouvelle', message: 'Username updated successfully' } },
    });

    expect(await changeUsername(deps, { newUsername: 'ada-nouvelle', currentPassword: 'mot-de-passe' })).toEqual({
      ok: true,
      data: { username: 'ada-nouvelle' },
    });
    expect(calls()).toEqual([
      { method: 'PATCH', path: '/api/v1/users/me/username', body: { newUsername: 'ada-nouvelle', currentPassword: 'mot-de-passe' } },
    ]);
  });

  test('les bornes de la passerelle se refusent localement, sans appel', async () => {
    const { deps, calls } = scriptedGateway({});
    for (const newUsername of ['ab', 'x'.repeat(17), 'a b', 'ada@x', 'étoile']) {
      const result = await changeUsername(deps, { newUsername, currentPassword: 'mot-de-passe' });
      expect(result.ok ? null : { status: result.status, field: result.field }).toEqual({ status: 0, field: 'newUsername' });
    }
    expect(calls()).toEqual([]);
  });

  test('un mot de passe vide se refuse sous son champ, sans appel', async () => {
    const { deps, calls } = scriptedGateway({});
    const result = await changeUsername(deps, { newUsername: 'ada-nouvelle', currentPassword: '' });
    expect(result.ok ? null : { status: result.status, field: result.field }).toEqual({ status: 0, field: 'currentPassword' });
    expect(calls()).toEqual([]);
  });

  test('un mot de passe erroné se pose sous le mot de passe, un pseudo pris sous le pseudo', async () => {
    const wrong = scriptedGateway({ [USERNAME]: { ok: false, status: 400, error: 'Current password is incorrect' } });
    expect(await changeUsername(wrong.deps, { newUsername: 'ada-nouvelle', currentPassword: 'faux' })).toMatchObject({ ok: false, field: 'currentPassword' });

    const taken = scriptedGateway({ [USERNAME]: { ok: false, status: 400, error: 'This username is already taken' } });
    const result = await changeUsername(taken.deps, { newUsername: 'pris', currentPassword: 'mot-de-passe' });
    expect(result.ok ? null : result.field).toBe('newUsername');
  });

  test('le plafond de 30 jours garde l’instant où le prochain changement est permis', async () => {
    const limited: ApiResult<unknown> = {
      ok: false,
      status: 429,
      error: 'Username change limited to once every 30 days',
      nextChangeAllowedAt: '2026-10-12T12:00:00.000Z',
    };
    const { deps } = scriptedGateway({ [USERNAME]: limited });
    const result = await changeUsername(deps, { newUsername: 'ada-nouvelle', currentPassword: 'mot-de-passe' });
    const failure = result.ok ? null : result;
    expect(failure?.status).toBe(429);
    expect(failure?.field).toBe('newUsername');
    expect(failure?.nextChangeAllowedAt).toBe('2026-10-12T12:00:00.000Z');
  });

  test('les fixtures changent le pseudo sans réseau', async () => {
    const { transport, calls } = scriptedTransport({});
    const result = await changeUsername({ source: 'fixtures', transport }, { newUsername: 'recette', currentPassword: 'n’importe' });
    expect(result.ok && result.data.username).toBe('recette');
    expect(calls()).toEqual([]);
  });
});

describe('initiateContactChange — POST /users/me/contact-changes', () => {
  test('e-mail : canal, valeur et mot de passe partent tels quels, la valeur en attente revient', async () => {
    const { deps, calls } = scriptedGateway({
      [INITIATE]: { ok: true, data: { message: 'Verification email sent to new address', channel: 'email', pendingValue: 'ada@nouvelle.example' } },
    });

    expect(
      await initiateContactChange(deps, { channel: 'email', value: 'ada@nouvelle.example', currentPassword: 'mot-de-passe' }),
    ).toEqual({
      ok: true,
      data: { channel: 'email', pendingValue: 'ada@nouvelle.example' },
    });
    expect(calls()).toEqual([
      {
        method: 'POST',
        path: '/api/v1/users/me/contact-changes',
        body: { channel: 'email', value: 'ada@nouvelle.example', currentPassword: 'mot-de-passe' },
      },
    ]);
  });

  test('téléphone : même corps, canal phone', async () => {
    const { deps, calls } = scriptedGateway({
      [INITIATE]: { ok: true, data: { message: 'Verification code sent to new number', channel: 'phone', pendingValue: '+33699998888' } },
    });

    expect(
      (await initiateContactChange(deps, { channel: 'phone', value: '+33699998888', currentPassword: 'mot-de-passe' })).ok,
    ).toBe(true);
    expect(calls()).toEqual([
      {
        method: 'POST',
        path: '/api/v1/users/me/contact-changes',
        body: { channel: 'phone', value: '+33699998888', currentPassword: 'mot-de-passe' },
      },
    ]);
  });

  test('valeur vide et mot de passe vide se refusent localement, sans appel', async () => {
    const { deps, calls } = scriptedGateway({});
    const emptyValue = await initiateContactChange(deps, { channel: 'email', value: '', currentPassword: 'mot-de-passe' });
    expect(emptyValue.ok ? null : { status: emptyValue.status, field: emptyValue.field }).toEqual({ status: 0, field: 'value' });
    const emptyPassword = await initiateContactChange(deps, { channel: 'email', value: 'ada@nouvelle.example', currentPassword: '' });
    expect(emptyPassword.ok ? null : { status: emptyPassword.status, field: emptyPassword.field }).toEqual({
      status: 0,
      field: 'currentPassword',
    });
    expect(calls()).toEqual([]);
  });

  test('mot de passe erroné sous le mot de passe, valeur déjà utilisée sous la valeur', async () => {
    const wrong = scriptedGateway({ [INITIATE]: { ok: false, status: 400, error: 'Current password is incorrect' } });
    const wrongResult = await initiateContactChange(wrong.deps, { channel: 'email', value: 'ada@nouvelle.example', currentPassword: 'faux' });
    expect(wrongResult.ok ? null : wrongResult.field).toBe('currentPassword');

    const taken = scriptedGateway({ [INITIATE]: { ok: false, status: 400, error: 'This email address is already in use' } });
    const takenResult = await initiateContactChange(taken.deps, { channel: 'email', value: 'pris@meeshy.example', currentPassword: 'mot-de-passe' });
    expect(takenResult.ok ? null : takenResult.field).toBe('value');
  });

  test('un domaine refusé (code, pas phrase) se pose sous la valeur', async () => {
    const { deps } = scriptedGateway({
      [INITIATE]: {
        ok: false,
        status: 400,
        error: "Cette adresse e-mail n'est pas acceptée : les adresses d'exemple, de test ou jetables ne permettent pas d'ouvrir un compte.",
        code: 'EMAIL_DOMAIN_NOT_ALLOWED',
      },
    });
    const result = await initiateContactChange(deps, { channel: 'email', value: 'ada@example.com', currentPassword: 'mot-de-passe' });
    expect(result.ok ? null : result.field).toBe('value');
  });

  test('le plafond par valeur cible se pose sous la valeur', async () => {
    const { deps } = scriptedGateway({
      [INITIATE]: { ok: false, status: 429, error: 'Trop de demandes de changement vers cette adresse. Veuillez patienter.' },
    });
    const result = await initiateContactChange(deps, { channel: 'email', value: 'ada@nouvelle.example', currentPassword: 'mot-de-passe' });
    expect(result.ok ? null : { status: result.status, field: result.field }).toEqual({ status: 429, field: 'value' });
  });

  test('les fixtures initient sans réseau', async () => {
    const { transport, calls } = scriptedTransport({});
    const result = await initiateContactChange(
      { source: 'fixtures', transport },
      { channel: 'phone', value: '+33699998888', currentPassword: 'n’importe' },
    );
    expect(result.ok && result.data.pendingValue).toBe('+33699998888');
    expect(calls()).toEqual([]);
  });
});

describe('verifyContactChange — POST /users/me/contact-changes/:channel/verify', () => {
  test('téléphone : le code part en « code », le profil servi est projeté, masqué et vérifié', async () => {
    const { deps, calls } = scriptedGateway({
      [VERIFY_PHONE]: {
        ok: true,
        data: {
          message: 'Contact updated successfully',
          user: wireUser({ phoneNumber: '+33699998888', phoneVerifiedAt: '2026-10-01T00:00:00.000Z' }),
        },
      },
    });

    const result = await verifyContactChange(deps, 'phone', '123456');
    expect(result.ok && result.data.phone).toEqual({ masked: '+33 •••• 88', verified: true });
    expect(result.ok && result.data.email).toEqual({ masked: 'a•••@meeshy.example', verified: true });
    expect(calls()).toEqual([{ method: 'POST', path: '/api/v1/users/me/contact-changes/phone/verify', body: { code: '123456' } }]);
  });

  test('e-mail : le jeton part en « code », la nouvelle adresse arrive masquée et vérifiée', async () => {
    const { deps, calls } = scriptedGateway({
      [VERIFY_EMAIL]: {
        ok: true,
        data: { message: 'Contact updated successfully', user: wireUser({ email: 'nouvelle@meeshy.example' }) },
      },
    });

    const result = await verifyContactChange(deps, 'email', 'jeton-du-lien');
    expect(result.ok && result.data.email).toEqual({ masked: 'n•••@meeshy.example', verified: true });
    expect(calls()).toEqual([{ method: 'POST', path: '/api/v1/users/me/contact-changes/email/verify', body: { code: 'jeton-du-lien' } }]);
  });

  test('un code vide se refuse localement, sans appel', async () => {
    const { deps, calls } = scriptedGateway({});
    const result = await verifyContactChange(deps, 'phone', '');
    expect(result.ok ? null : { status: result.status, field: result.field }).toEqual({ status: 0, field: 'code' });
    expect(calls()).toEqual([]);
  });

  test('code faux ou expiré se posent sous le code', async () => {
    const wrong = scriptedGateway({ [VERIFY_PHONE]: { ok: false, status: 400, error: 'Invalid verification code' } });
    expect(await verifyContactChange(wrong.deps, 'phone', '000000')).toMatchObject({ ok: false, field: 'code' });

    const expired = scriptedGateway({ [VERIFY_PHONE]: { ok: false, status: 400, error: 'Verification code has expired' } });
    const expiredResult = await verifyContactChange(expired.deps, 'phone', '123456');
    expect(expiredResult.ok ? null : expiredResult.field).toBe('code');
  });

  test('un succès sans profil lisible est un échec, jamais un profil vide', async () => {
    const { deps } = scriptedGateway({ [VERIFY_PHONE]: { ok: true, data: { message: 'Contact updated successfully' } } });
    expect((await verifyContactChange(deps, 'phone', '123456')).ok).toBe(false);
  });

  test('les fixtures vérifient sans réseau', async () => {
    const { transport, calls } = scriptedTransport({});
    expect((await verifyContactChange({ source: 'fixtures', transport }, 'phone', '123456')).ok).toBe(true);
    expect(calls()).toEqual([]);
  });
});

describe('resendContactChange — POST /users/me/contact-changes/:channel/resend', () => {
  test('téléphone : aucun corps, la valeur en attente revient', async () => {
    const { deps, calls } = scriptedGateway({
      [RESEND_PHONE]: { ok: true, data: { message: 'Verification code resent', channel: 'phone', pendingValue: '+33699998888' } },
    });

    expect(await resendContactChange(deps, 'phone')).toEqual({
      ok: true,
      data: { channel: 'phone', pendingValue: '+33699998888' },
    });
    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.method).toBe('POST');
    expect(calls()[0]?.path).toBe('/api/v1/users/me/contact-changes/phone/resend');
    expect(calls()[0]?.body).toBeUndefined();
  });

  test('e-mail : renvoi sans corps', async () => {
    const { deps, calls } = scriptedGateway({
      [RESEND_EMAIL]: { ok: true, data: { message: 'Verification email resent', channel: 'email', pendingValue: 'ada@nouvelle.example' } },
    });
    expect((await resendContactChange(deps, 'email')).ok).toBe(true);
    expect(calls()[0]?.path).toBe('/api/v1/users/me/contact-changes/email/resend');
    expect(calls()[0]?.body).toBeUndefined();
  });

  test('sans demande en attente, le refus remonte tel quel', async () => {
    const { deps } = scriptedGateway({ [RESEND_PHONE]: { ok: false, status: 400, error: 'No pending phone change' } });
    const result = await resendContactChange(deps, 'phone');
    expect(result.ok ? null : { status: result.status, error: result.error }).toEqual({ status: 400, error: 'No pending phone change' });
  });

  test('les fixtures renvoient sans réseau', async () => {
    const { transport, calls } = scriptedTransport({});
    expect((await resendContactChange({ source: 'fixtures', transport }, 'email')).ok).toBe(true);
    expect(calls()).toEqual([]);
  });
});

describe('loadContactChangeStatus — GET /users/me/contact-changes', () => {
  test('les deux canaux, en attente ou non, avec échéance', async () => {
    const { deps, calls } = scriptedGateway({
      [STATUS]: {
        ok: true,
        data: {
          email: { pending: true, value: 'ada@nouvelle.example', expiresAt: '2026-10-02T12:00:00.000Z' },
          phone: { pending: false, value: null, expiresAt: null },
        },
      },
    });

    expect(await loadContactChangeStatus(deps)).toEqual({
      ok: true,
      data: {
        email: { pending: true, value: 'ada@nouvelle.example', expiresAt: '2026-10-02T12:00:00.000Z' },
        phone: { pending: false, value: null, expiresAt: null },
      },
    });
    expect(calls()).toEqual([{ method: 'GET', path: '/api/v1/users/me/contact-changes' }]);
  });

  test('les fixtures disent l’absence de demande sans réseau', async () => {
    const { transport, calls } = scriptedTransport({});
    const result = await loadContactChangeStatus({ source: 'fixtures', transport });
    expect(result.ok && result.data.email.pending).toBe(false);
    expect(result.ok && result.data.phone.pending).toBe(false);
    expect(calls()).toEqual([]);
  });
});

/* La passerelle ne sert, sur ces refus, qu’une phrase (anglaise, ou le code
   `EMAIL_DOMAIN_NOT_ALLOWED`) et aucun autre motif. Elle est lue ICI, une fois. */
describe('identityFailureOf — un refus motivé', () => {
  test('mot de passe, identique, déjà pris, domaine refusé', () => {
    expect(identityFailureOf({ ok: false, status: 400, error: 'Current password is incorrect' })).toBe('wrong-password');
    expect(identityFailureOf({ ok: false, status: 400, error: 'New username must be different from current username' })).toBe('unchanged');
    expect(identityFailureOf({ ok: false, status: 400, error: 'New email must be different from current email' })).toBe('unchanged');
    expect(identityFailureOf({ ok: false, status: 400, error: 'New phone number must be different from current number' })).toBe('unchanged');
    expect(identityFailureOf({ ok: false, status: 400, error: 'This username is already taken' })).toBe('taken');
    expect(identityFailureOf({ ok: false, status: 400, error: 'This email address is already in use' })).toBe('taken');
    expect(identityFailureOf({ ok: false, status: 400, error: 'This phone number is no longer available' })).toBe('taken');
    expect(
      identityFailureOf({
        ok: false,
        status: 400,
        error: "Cette adresse e-mail n'est pas acceptée",
        code: 'EMAIL_DOMAIN_NOT_ALLOWED',
      }),
    ).toBe('domain-refused');
  });

  test('code faux, expiré, sans demande en attente', () => {
    expect(identityFailureOf({ ok: false, status: 400, error: 'Invalid verification code' })).toBe('invalid-code');
    expect(identityFailureOf({ ok: false, status: 400, error: 'Invalid verification token' })).toBe('invalid-code');
    expect(identityFailureOf({ ok: false, status: 400, error: 'Verification code has expired' })).toBe('expired');
    expect(identityFailureOf({ ok: false, status: 400, error: 'Verification token has expired' })).toBe('expired');
    expect(identityFailureOf({ ok: false, status: 400, error: 'No pending email change' })).toBe('no-pending');
    expect(identityFailureOf({ ok: false, status: 400, error: 'No pending phone change' })).toBe('no-pending');
    expect(identityFailureOf({ ok: false, status: 400, error: 'Autre phrase' })).toBe('invalid');
  });

  test('sans session, trop de tentatives, hors ligne, panne', () => {
    expect(identityFailureOf({ ok: false, status: 401, error: 'Authentication required' })).toBe('signed-out');
    expect(identityFailureOf({ ok: false, status: 429, error: 'Too many invalid codes. The phone change request has been cancelled.' })).toBe('no-pending');
    expect(identityFailureOf({ ok: false, status: 429, error: 'Trop de demandes de changement de contact. Veuillez patienter.' })).toBe('rate-limited');
    expect(identityFailureOf({ ok: false, status: 0, error: 'x' })).toBe('offline');
    expect(identityFailureOf({ ok: false, status: 500, error: 'x' })).toBe('unavailable');
  });
});
