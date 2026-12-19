import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PhoneCodeForm, type PhoneCodeDeps } from './phone-code-form';

/**
 * **LE NUMÉRO ET LE CODE SMS SONT DE VRAIS FORMULAIRES** (#21151) : Entrée
 * soumet l'étape en cours comme le bouton principal, jamais un code incomplet,
 * et les boutons secondaires (Modifier, Renvoyer) ne soumettent rien.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

function recorder() {
  const calls: string[] = [];
  const deps: PhoneCodeDeps = {
    requestPhoneCode: async (phone) => {
      calls.push(`phone:${phone}`);
      return { ok: true, data: {} };
    },
    verifyPhoneCode: async (code) => {
      calls.push(`code:${code}`);
      return { ok: true, data: {} };
    },
  };
  return { calls, deps };
}

async function mountAtPhoneStep(deps: PhoneCodeDeps) {
  const host = await mounter.mount(<PhoneCodeForm language="fr" deps={deps} onVerified={() => undefined} />);
  await mounter.click(buttonNamed(host, 'Ajouter'));
  return host;
}

async function mountAtCodeStep(deps: PhoneCodeDeps) {
  const host = await mountAtPhoneStep(deps);
  mounter.type(host, '#activation-phone', '+33 6 12 34 56 78');
  await mounter.submit(host);
  return host;
}

describe('le numéro et le code SMS se valident par Entrée (#21151)', () => {
  test('l’étape numéro est un formulaire dont le bouton principal soumet', async () => {
    const { deps } = recorder();
    const host = await mountAtPhoneStep(deps);
    const input = host.querySelector<HTMLInputElement>('#activation-phone');
    expect(input?.form).not.toBeNull();
    expect(input?.getAttribute('enterkeyhint')).toBe('send');
    expect(buttonNamed(host, 'Envoyer le code')?.type).toBe('submit');
  });

  test('le système propose mon numéro complet, indicatif compris (#21160)', async () => {
    const { deps } = recorder();
    const host = await mountAtPhoneStep(deps);
    const input = host.querySelector<HTMLInputElement>('#activation-phone');
    expect(input?.getAttribute('type')).toBe('tel');
    expect(input?.getAttribute('autocomplete')).toBe('tel');
  });

  test('Entrée dans un numéro rempli demande le code une seule fois', async () => {
    const { calls, deps } = recorder();
    await mountAtCodeStep(deps);
    expect(calls).toEqual(['phone:+33 6 12 34 56 78']);
  });

  test('Entrée sur un numéro vide n’envoie rien', async () => {
    const { calls, deps } = recorder();
    const host = await mountAtPhoneStep(deps);
    await mounter.submit(host);
    expect(calls).toEqual([]);
  });

  test('le champ code borne la saisie à six chiffres et annonce « terminé »', async () => {
    const { deps } = recorder();
    const host = await mountAtCodeStep(deps);
    const input = host.querySelector<HTMLInputElement>('#activation-phone-code');
    expect(input?.form).not.toBeNull();
    expect(input?.hasAttribute('maxlength')).toBe(false);
    expect(input?.getAttribute('enterkeyhint')).toBe('done');
    expect(input?.getAttribute('autocomplete')).toBe('one-time-code');
    expect(buttonNamed(host, 'Valider')?.type).toBe('submit');
  });

  test('un code collé « 654 321 » garde ses six chiffres', async () => {
    const { deps } = recorder();
    const host = await mountAtCodeStep(deps);
    const input = host.querySelector<HTMLInputElement>('#activation-phone-code');
    if (input === null) throw new Error('champ du code absent');
    act(() => {
      input.value = '654 321';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(input.value).toBe('654321');
  });

  test('Entrée sur un code à 5 chiffres ne vérifie rien, à 6 chiffres vérifie une fois', async () => {
    const { calls, deps } = recorder();
    const host = await mountAtCodeStep(deps);
    mounter.type(host, '#activation-phone-code', '65432');
    await mounter.submit(host);
    expect(calls).toEqual(['phone:+33 6 12 34 56 78']);
    mounter.type(host, '#activation-phone-code', '654321');
    await mounter.submit(host);
    expect(calls).toEqual(['phone:+33 6 12 34 56 78', 'code:654321']);
  });

  test('un clic sur le bouton principal vérifie une seule fois', async () => {
    const { calls, deps } = recorder();
    const host = await mountAtCodeStep(deps);
    mounter.type(host, '#activation-phone-code', '654321');
    await mounter.click(buttonNamed(host, 'Valider'));
    expect(calls).toEqual(['phone:+33 6 12 34 56 78', 'code:654321']);
  });

  test('Modifier et Renvoyer ne soumettent pas le formulaire', async () => {
    const { calls, deps } = recorder();
    const host = await mountAtCodeStep(deps);
    mounter.type(host, '#activation-phone-code', '654321');
    const edit = buttonNamed(host, 'Modifier le numéro');
    const resend = buttonNamed(host, 'Renvoyer le code');
    expect(edit?.type).toBe('button');
    expect(resend?.type).toBe('button');
    await mounter.click(resend);
    expect(calls).toEqual(['phone:+33 6 12 34 56 78', 'phone:+33 6 12 34 56 78']);
  });
});
