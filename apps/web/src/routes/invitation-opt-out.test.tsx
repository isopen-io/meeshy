import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiFailure, ApiResult } from '@/lib/api/http';
import type { InvitationOptOutLink, InvitationOptOutResult } from '@/lib/api/invitation-opt-out';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadInvitationOptOutCatalog, translateInvitationOptOut as translate } from '@/lib/i18n-invitation-opt-out-catalog';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { INVITATION_OPT_OUT_KEYS, InvitationOptOutPage, type InvitationOptOutPageDeps } from './invitation-opt-out';

/**
 * `/invitations/opt-out` (#19321) — le lien « Ne plus recevoir d'invitation »
 * de l'e-mail d'invitation. Sans session, sans adresse en clair : l'empreinte
 * et sa clé seules, et c'est le CLIC qui les remet au POST — jamais au
 * montage, pour qu'un pré-chargeur de liens ne désinscrive personne.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadInterfaceCatalog('en')]);
  await loadInvitationOptOutCatalog('en');
  await loadInvitationOptOutCatalog('fr');
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(unmountAll);

const LINK: InvitationOptOutLink = { address: 'a'.repeat(64), key: 'b'.repeat(64) };

const refused = (status: number, code?: string): ApiFailure => ({ ok: false, status, error: 'refus', ...(code === undefined ? {} : { code }) });

function scripted(reply: ApiResult<InvitationOptOutResult> = refused(500)) {
  const sent: InvitationOptOutLink[] = [];
  const deps: InvitationOptOutPageDeps = {
    optOut: async (link) => {
      sent.push(link);
      return reply;
    },
  };
  return { deps, sent };
}

describe('le lien « ne plus recevoir d’invitation »', () => {
  test('la page dit la conséquence, et rien ne part avant le clic', async () => {
    const script = scripted();
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={script.deps} />);
    expect(host.querySelector('h1')?.textContent).toBe(translate('fr', 'invitationOptOut.title'));
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).not.toBeNull();
    expect(script.sent).toEqual([]);
  });

  test('l’empreinte et la clé ne sont jamais affichées', async () => {
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={scripted().deps} />);
    expect(host.textContent).not.toContain(LINK.address);
    expect(host.textContent).not.toContain(LINK.key);
  });

  test('le clic envoie l’empreinte et la clé, puis la page dit que la désinscription est faite', async () => {
    const script = scripted({ ok: true, data: { optedOut: true } });
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={script.deps} />);
    await click(buttonNamed(host, translate('fr', 'invitationOptOut.action')));
    expect(script.sent).toEqual([LINK]);
    expect(host.querySelector('h1')?.textContent).toBe(translate('fr', 'invitationOptOut.done.title'));
    expect(host.textContent).toContain(translate('fr', 'invitationOptOut.done.body'));
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).toBeNull();
  });

  test('sans paramètres, la page dit que le lien est invalide et n’offre aucun geste', async () => {
    const script = scripted();
    const host = await mount(<InvitationOptOutPage link={null} online language="fr" deps={script.deps} />);
    expect(host.textContent).toContain(translate('fr', 'invitationOptOut.invalid'));
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).toBeNull();
    expect(script.sent).toEqual([]);
  });

  test('une empreinte mal formée dit que le lien est invalide, sans aucun appel', async () => {
    const script = scripted();
    const host = await mount(<InvitationOptOutPage link={{ address: 'pas-une-empreinte', key: LINK.key }} online language="fr" deps={script.deps} />);
    expect(host.textContent).toContain(translate('fr', 'invitationOptOut.invalid'));
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).toBeNull();
    expect(script.sent).toEqual([]);
  });

  test('une clé mal formée dit que le lien est invalide, sans aucun appel', async () => {
    const script = scripted();
    const host = await mount(<InvitationOptOutPage link={{ address: LINK.address, key: 'abc' }} online language="fr" deps={script.deps} />);
    expect(host.textContent).toContain(translate('fr', 'invitationOptOut.invalid'));
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).toBeNull();
    expect(script.sent).toEqual([]);
  });

  test('une clé forgée (404) dit que le lien est invalide et retire le geste', async () => {
    const script = scripted(refused(404, 'INVITATION_NOT_FOUND'));
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={script.deps} />);
    await click(buttonNamed(host, translate('fr', 'invitationOptOut.action')));
    expect(script.sent).toEqual([LINK]);
    expect(host.textContent).toContain(translate('fr', 'invitationOptOut.invalid'));
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).toBeNull();
  });

  test('un corps refusé (400) dit que le lien est invalide et retire le geste', async () => {
    const script = scripted(refused(400, 'VALIDATION_ERROR'));
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={script.deps} />);
    await click(buttonNamed(host, translate('fr', 'invitationOptOut.action')));
    expect(host.textContent).toContain(translate('fr', 'invitationOptOut.invalid'));
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).toBeNull();
  });

  test('une panne réseau alerte et garde le geste pour réessayer', async () => {
    const script = scripted(refused(0));
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={script.deps} />);
    await click(buttonNamed(host, translate('fr', 'invitationOptOut.action')));
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).not.toBeNull();
  });

  test('une panne de la passerelle (500) alerte et garde le geste pour réessayer', async () => {
    const script = scripted(refused(500));
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={script.deps} />);
    await click(buttonNamed(host, translate('fr', 'invitationOptOut.action')));
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).not.toBeNull();
  });

  test('trop de tentatives (429) alerte et garde le geste pour réessayer', async () => {
    const script = scripted(refused(429));
    const host = await mount(<InvitationOptOutPage link={LINK} online language="fr" deps={script.deps} />);
    await click(buttonNamed(host, translate('fr', 'invitationOptOut.action')));
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))).not.toBeNull();
  });

  test('hors ligne : le geste attend le réseau', async () => {
    const host = await mount(<InvitationOptOutPage link={LINK} online={false} language="fr" deps={scripted().deps} />);
    expect(buttonNamed(host, translate('fr', 'invitationOptOut.action'))?.disabled).toBe(true);
  });

  test('les sept langues ont chacune leur texte, jamais une recopie du français', async () => {
    for (const language of ['en', 'es', 'pt', 'de', 'it', 'ar'] as const) {
      await loadInvitationOptOutCatalog(language);
      const texts = INVITATION_OPT_OUT_KEYS.map((key) => translate(language, key));
      expect({ language, empty: texts.filter((text) => text.trim() === '' || INVITATION_OPT_OUT_KEYS.includes(text as never)) }).toEqual({ language, empty: [] });
      expect({ language, same: INVITATION_OPT_OUT_KEYS.filter((key) => translate(language, key) === translate('fr', key)) }).toEqual({ language, same: [] });
    }
  });
});
