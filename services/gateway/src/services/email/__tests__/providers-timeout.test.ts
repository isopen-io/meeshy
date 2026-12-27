/**
 * Un fournisseur d'e-mail muet ne retient pas l'envoi : `EmailService` ne passe
 * au suivant que sur une ERREUR, et axios n'a aucune limite par défaut.
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import axios from 'axios';
import { EMAIL_PROVIDER_TIMEOUT_MS, sendViaBrevo, sendViaMailgun, sendViaSendGrid } from '../providers';

const sender = { name: 'Meeshy', email: 'no-reply@example.test' };
const mail = { to: 'a@example.test', subject: 's', html: '<p>h</p>', text: 't' };

describe('les fournisseurs d’e-mail répondent dans un délai, ou échouent', () => {
  const domain = process.env.MAILGUN_DOMAIN;
  afterEach(() => {
    jest.restoreAllMocks();
    if (domain === undefined) delete process.env.MAILGUN_DOMAIN;
    else process.env.MAILGUN_DOMAIN = domain;
  });

  it.each([
    ['Brevo', sendViaBrevo],
    ['SendGrid', sendViaSendGrid],
    ['Mailgun', sendViaMailgun],
  ])('%s', async (_name, send) => {
    process.env.MAILGUN_DOMAIN = 'mg.example.test';
    const post = jest.spyOn(axios, 'post').mockResolvedValue({ status: 200, data: {}, headers: {} });

    await send('key', sender, mail);

    const config = post.mock.calls[0]?.[2];
    expect(config?.timeout).toBe(EMAIL_PROVIDER_TIMEOUT_MS);
    expect(config?.signal).toBeInstanceOf(AbortSignal);
    expect(config?.headers).toBeDefined();
  });
});
