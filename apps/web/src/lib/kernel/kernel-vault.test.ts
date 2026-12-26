import { describe, expect, test } from 'bun:test';

import { idleUpload } from '@/lib/media/idle-upload';
import { FakeXhr } from '@/test-support/fake-xhr';
import { CODE, FOLDER_CODE, kernelBench, SECRET_NAME, SECRET_TEXT, secretFile, until } from '@/test-support/kernel-bench';

import { phaseOf } from './kernel-laws';
import { shownType } from './kernel-library';
import { createKernelService } from './kernel-service';
import { createKernelTransport } from './kernel-transport';
import { createKernelVault, type KernelVault } from './kernel-vault';
import { decodeStatus } from './kernel-wire';
import { opaqueEngine } from './opaque-engine';

const phase = (vault: KernelVault) => vault.store.getState().phase.kind;
const entries = (vault: KernelVault) => vault.store.getState().library.entries;

async function opened() {
  const bench = await kernelBench();
  await bench.vault.refresh();
  expect(await bench.vault.create(CODE, 'alphanumeric')).toBe('created');
  return bench;
}

describe('créer et ouvrir', () => {
  test('le coffre créé est ouvert, la passerelle a essayé le code avant de le poser et connaît sa forme', async () => {
    const { vault, gateway } = await opened();
    expect(phase(vault)).toBe('open');
    expect(vault.store.getState().status?.codeKind).toBe('alphanumeric');
    expect(gateway.paths().filter((path) => path.startsWith('POST'))).toEqual(['POST /setup/start', 'POST /setup/trial', 'POST /setup/finish']);
    expect(gateway.seen.at(-2)?.json?.firstSinceLaunch).toBe(true);
  });

  test('un second appareil ouvre avec le code, et lit ce que le premier a gardé', async () => {
    const { vault, another } = await opened();
    expect(await vault.library.add(secretFile())).toEqual({ kept: true });
    const other = another();
    expect(await other.unlock(CODE)).toEqual({ kind: 'opened' });
    await other.library.loadReadable();
    const entry = entries(other).DOCUMENT?.[0];
    expect(entry?.manifest.name).toBe(SECRET_NAME);
    if (entry === undefined) throw new Error('attendu');
    const content = await other.library.content(entry);
    expect('blob' in content ? await content.blob.text() : content).toBe(SECRET_TEXT);
  });

  test('un code faux est compté, dit combien il reste, et rien ne s’ouvre', async () => {
    const { another, gateway } = await opened();
    const other = another();
    const outcome = await other.unlock('riviere-42-jour');
    expect(outcome).toMatchObject({ kind: 'wrong', info: { failures: 1, attemptsBeforeNextConsequence: 2, nextConsequenceIsDestroy: false, nextFailureDestroys: false } });
    expect(gateway.paths().at(-2)).toBe('POST /unlock/abort');
    expect(phase(other)).toBe('locked');
  });

  test('la pause rend le pavé à son échéance ; le dixième échec détruit', async () => {
    const { another, gateway, advance } = await opened();
    const other = another();
    gateway.setFailures(2);
    expect((await other.unlock('faux-code-1')).kind).toBe('paused');
    expect(phase(other)).toBe('paused');
    other.tick();
    expect(phase(other)).toBe('paused');
    advance(24 * 3_600_000);
    other.tick();
    expect(phase(other)).toBe('locked');
    gateway.setFailures(9);
    expect(await other.unlock('faux-code-2', null, { lastTryAccepted: true })).toEqual({ kind: 'destroyed' });
    expect(other.store.getState().phase).toMatchObject({ kind: 'destroyed', byFailures: true });
  });

  test('sans route d’essai, la création finit sans preuve ; un essai qui n’ouvre pas ne pose rien', async () => {
    const old = await kernelBench({ knowsTrial: false });
    expect(await old.vault.create(CODE, 'digits')).toBe('created');
    expect(old.gateway.seen.find(({ path }) => path.endsWith('/setup/finish'))?.json?.proof).toBeUndefined();

    const altered = await kernelBench();
    altered.gateway.answer('/api/v1/me/kernel/setup/trial', () => altered.gateway.ok({ wrappedKey: 'A'.repeat(80), loginResponse: 'A'.repeat(428), trialToken: 't', categories: [] }));
    expect(await altered.vault.create(CODE, 'alphanumeric')).toBe('failed');
    expect(altered.gateway.state()).toBe('NONE');
  });

  test('un dossier dont la clé reçue a changé en route arrête la création', async () => {
    const { vault, gateway } = await kernelBench();
    const path = '/api/v1/me/kernel/setup/trial';
    gateway.answer(path, () => {
      const request = gateway.seen.at(-1);
      if (request === undefined) throw new Error('attendu');
      const reply = gateway.respond(request);
      const body = JSON.parse(new TextDecoder().decode(reply.body)) as { data: { categories: { wrappedKey: string }[] } };
      const [first, ...rest] = body.data.categories;
      return gateway.ok({ ...body.data, categories: [{ ...first, wrappedKey: 'B'.repeat(80) }, ...rest] });
    });
    expect(await vault.create(CODE, 'alphanumeric')).toBe('failed');
    expect(gateway.state()).toBe('NONE');
  });

  test('une réponse finale perdue se dit « non confirmée », jamais « échouée »', async () => {
    const { vault, gateway } = await kernelBench();
    gateway.answer('/api/v1/me/kernel/setup/finish', () => gateway.refuse(502, 'X'));
    expect(await vault.create(CODE, 'alphanumeric')).toBe('unconfirmed');
    expect(vault.store.getState().creationUnconfirmed).toBe(true);
  });
});

describe('sortir efface et révoque (#24420)', () => {
  test('quitter révoque la session et ne laisse ni clé ni nom en mémoire', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(secretFile());
    expect(gateway.sessions.size).toBe(1);
    const leaving = vault.leave();
    expect(vault.store.getState()).toMatchObject({ readable: [], library: { entries: {}, listing: [] }, phase: { kind: 'loading' } });
    await leaving;
    expect(gateway.sessions.size).toBe(0);
    expect(gateway.seen.at(-1)).toMatchObject({ path: '/api/v1/me/kernel/lock', keepalive: true });
  });

  test('l’onglet masqué referme, et rien ne s’ouvre tant qu’il l’est', async () => {
    const { vault, gateway } = await opened();
    vault.hidden();
    expect(vault.store.getState().readable).toEqual([]);
    expect(await vault.unlock(CODE)).toEqual({ kind: 'failed', problem: 'locked' });
    vault.shown();
    expect(await vault.unlock(CODE)).toEqual({ kind: 'opened' });
    expect(gateway.sessions.size).toBe(1);
  });

  test('une ouverture doublée par une sortie n’adopte rien, et sa session est révoquée', async () => {
    const { vault, gateway } = await opened();
    await vault.lock();
    gateway.answer('/api/v1/me/kernel/unlock/finish', () => {
      const request = gateway.seen.at(-1);
      if (request === undefined) throw new Error('attendu');
      const reply = gateway.respond(request);
      vault.hidden();
      return reply;
    });
    expect(await vault.unlock(CODE)).toMatchObject({ kind: 'failed' });
    expect(vault.store.getState().readable).toEqual([]);
    expect(gateway.sessions.size).toBe(0);
  });

  test('une liste ou un contenu arrivés après la fermeture sont jetés', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(secretFile());
    const entry = entries(vault).DOCUMENT?.[0];
    if (entry === undefined) throw new Error('attendu');
    const late = (path: string) =>
      gateway.answer(path, async () => {
        const request = gateway.seen.at(-1);
        if (request === undefined) throw new Error('attendu');
        const reply = gateway.respond(request);
        void vault.leave();
        return reply;
      });
    late(`/api/v1/me/kernel/items/${entry.id}/parts/0`);
    expect(await vault.library.content(entry)).toEqual({ problem: 'locked' });
    gateway.restore();
    await vault.unlock(CODE);
    late('/api/v1/me/kernel/items');
    await vault.library.loadEntries('DOCUMENT');
    expect(vault.store.getState().library).toEqual({ entries: {}, listing: [], failed: {}, unreadable: {} });
  });

  test('une session échue se referme à son échéance, sans attendre un geste', async () => {
    const { vault, advance, gateway } = await opened();
    advance(15 * 60_000);
    vault.tick();
    expect(vault.store.getState().readable).toEqual([]);
    await until('verrouillé, session révoquée', () => phase(vault) === 'locked' && gateway.sessions.size === 0);
    expect(gateway.sessions.size).toBe(0);
  });

  test('une session que la passerelle ne connaît plus referme le coffre', async () => {
    const { vault, gateway } = await opened();
    gateway.sessions.clear();
    expect(await vault.library.add(secretFile())).toEqual({ kept: false, problem: 'locked' });
    await until('verrouillé', () => phase(vault) === 'locked');
  });

  test('un coffre détruit ailleurs ne garde aucune clé ici', async () => {
    const { vault, another } = await opened();
    await another().destroy('mot-de-passe');
    await vault.refresh();
    expect(vault.store.getState().readable).toEqual([]);
    expect(phase(vault)).toBe('destroyed');
  });
});

describe('`kernel:state`', () => {
  test('son propre écho ne referme rien ; celui d’un autre, ou sans origine, verrouille', async () => {
    const { vault, gateway } = await opened();
    const origin = gateway.seen.find(({ path }) => path.endsWith('/setup/finish'))?.json?.origin;
    vault.stateChanged({ reason: 'created', origin: String(origin) });
    expect(phase(vault)).toBe('open');
    vault.stateChanged({ reason: 'created', origin: String(origin) });
    expect(vault.store.getState().readable).toEqual([]);
    await until('verrouillé', () => phase(vault) === 'locked');
    await vault.unlock(CODE);
    vault.stateChanged(null);
    expect(vault.store.getState().readable).toEqual([]);
  });
});

describe('les codes', () => {
  test('changer le code : l’ancien n’ouvre plus, le nouveau ouvre, aucun fichier n’est rechiffré', async () => {
    const { vault, another, gateway } = await opened();
    await vault.library.add(secretFile());
    const stored = JSON.stringify([...gateway.items.values()].map(({ json }) => json));
    expect(await vault.changeVaultCode('montagne-81-gel', 'alphanumeric')).toBeNull();
    expect(JSON.stringify([...gateway.items.values()].map(({ json }) => json))).toBe(stored);
    expect((await another().unlock(CODE)).kind).toBe('wrong');
    expect((await another().unlock('montagne-81-gel')).kind).toBe('opened');
  });

  test('un dossier à code propre se demande, se rouvre, garde une minute, puis hérite de nouveau', async () => {
    const { vault, another, advance } = await opened();
    await vault.library.add(secretFile());
    expect(await vault.setOwnCode(FOLDER_CODE, 'DOCUMENT')).toBeNull();
    const other = another();
    await other.unlock(CODE);
    expect(other.isReadable('IMAGE')).toBe(true);
    expect(other.isReadable('DOCUMENT')).toBe(false);
    expect(await other.unlock('mauvais-code-1', 'DOCUMENT')).toMatchObject({ kind: 'wrong', info: { failures: 1, attemptsBeforeNextConsequence: 2 } });
    expect(phase(other)).toBe('open');
    expect((await other.unlock(FOLDER_CODE, 'DOCUMENT')).kind).toBe('opened');
    await other.library.loadEntries('DOCUMENT');
    expect(entries(other).DOCUMENT?.[0]?.manifest.name).toBe(SECRET_NAME);

    other.categoryLeft('DOCUMENT');
    advance(59_000);
    other.tick();
    expect(other.isReadable('DOCUMENT')).toBe(true);
    advance(1_000);
    other.tick();
    expect(other.isReadable('DOCUMENT')).toBe(false);
    expect(entries(other).DOCUMENT).toBeUndefined();
    expect(phase(other)).toBe('open');

    await other.unlock(FOLDER_CODE, 'DOCUMENT');
    expect(await other.removeOwnCode('DOCUMENT')).toBeNull();
    const third = another();
    await third.unlock(CODE);
    expect(third.isReadable('DOCUMENT')).toBe(true);
  });

  test('un code de dossier qui n’a pas pu être posé reste à poser', async () => {
    const { vault, gateway } = await opened();
    gateway.answer('/api/v1/me/kernel/code/finish', () => gateway.refuse(429, 'KERNEL_TOO_MANY_CODE_CHANGES'));
    const remaining = await vault.applyOwnCodes(new Map([['IMAGE', FOLDER_CODE]]));
    expect([...remaining.keys()]).toEqual(['IMAGE']);
  });

  test('un code de dossier posé dont la réponse s’est perdue ne se dit pas « pas posé »', async () => {
    const { vault, gateway } = await opened();
    gateway.answer('/api/v1/me/kernel/code/finish', () => {
      const request = gateway.seen.at(-1);
      if (request === undefined) throw new Error('attendu');
      if (request.json?.target === 'VIDEO') return gateway.refuse(429, 'KERNEL_TOO_MANY_CODE_CHANGES');
      gateway.respond(request);
      return gateway.refuse(502, 'BAD_GATEWAY');
    });
    const remaining = await vault.applyOwnCodes(new Map([['IMAGE', FOLDER_CODE], ['VIDEO', FOLDER_CODE]]));
    expect(vault.mode('IMAGE')).toBe('OWN_CODE');
    expect([...remaining.keys()]).toEqual(['VIDEO']);
  });

  test('un essai qui n’ouvre pas garde l’ancien code', async () => {
    const { vault, another, gateway } = await opened();
    gateway.answer('/api/v1/me/kernel/code/trial', () => {
      const request = gateway.seen.at(-1);
      if (request === undefined) throw new Error('attendu');
      const body = JSON.parse(new TextDecoder().decode(gateway.respond(request).body)) as { data: object };
      return gateway.ok({ ...body.data, wrappedKey: 'C'.repeat(80) });
    });
    expect(await vault.changeVaultCode('montagne-81-gel', 'alphanumeric')).toBe('code-not-proven');
    gateway.restore();
    expect((await another().unlock(CODE)).kind).toBe('opened');
  });
});

describe('ranger, retirer, détruire', () => {
  test('une part figée arrête l’ajout, qui le dit ; sa reprise garde le même élément, une fois (#26492)', async () => {
    const { gateway, vault: maker, now } = await opened();
    await maker.leave();
    const stuck = createKernelTransport({ base: '', credential: () => null, identity: () => null, upload: (url, init) => idleUpload(20, url, init, () => new FakeXhr()) });
    let isFrozen = true;
    const vault = createKernelVault({ service: createKernelService({ transport: (request) => (request.bytes !== undefined && isFrozen ? stuck(request) : gateway.transport(request)) }), opaque: opaqueEngine, now });
    await vault.unlock(CODE);
    const incoming = secretFile();
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'offline' });
    isFrozen = false;
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect([...gateway.items.values()].map(({ state }) => state)).toEqual(['COMMITTED']);
  });

  test('un échec se dit, garde l’élément, et sa reprise ne crée pas de doublon', async () => {
    const { vault, gateway } = await opened();
    const incoming = secretFile();
    gateway.answer('/api/v1/me/kernel/items', () => gateway.refuse(409, 'KERNEL_QUOTA_EXCEEDED'));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'full' });
    gateway.restore();
    const itemsPath = '/api/v1/me/kernel/items/item-';
    const first = [...Array(9)].map((_, at) => `${itemsPath}${String(at)}/commit`);
    first.forEach((path) => gateway.answer(path, () => gateway.refuse(500, 'X')));
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
    gateway.restore();
    expect(await vault.library.add(incoming)).toEqual({ kept: true });
    expect(gateway.items.size).toBe(1);
    expect(await vault.library.add(incoming)).toEqual({ kept: false, problem: 'generic' });
  });

  test('retirer enlève l’élément ici et là-bas', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(secretFile());
    const entry = entries(vault).DOCUMENT?.[0];
    if (entry === undefined) throw new Error('attendu');
    expect(await vault.library.remove(entry)).toBeNull();
    expect(entries(vault).DOCUMENT).toEqual([]);
    expect(gateway.items.size).toBe(0);
  });

  test('un élément altéré par la passerelle ne s’ouvre pas', async () => {
    const { vault, gateway } = await opened();
    await vault.library.add(secretFile());
    const entry = entries(vault).DOCUMENT?.[0];
    if (entry === undefined) throw new Error('attendu');
    gateway.answer(`/api/v1/me/kernel/items/${entry.id}/parts/0`, () => ({ status: 200, body: new Uint8Array(SECRET_TEXT.length + 28) }));
    expect(await vault.library.content(entry)).toEqual({ problem: 'generic' });
  });

  test('détruire demande le bon mot de passe du compte, puis ne laisse rien', async () => {
    const { vault } = await opened();
    expect(await vault.destroy('faux')).toBe('password');
    expect(phase(vault)).toBe('open');
    expect(await vault.destroy('mot-de-passe')).toBeNull();
    expect(vault.store.getState().readable).toEqual([]);
    expect(phase(vault)).toBe('destroyed');
  });
});

describe('ce que la passerelle voit', () => {
  test('ni le code, ni un nom, ni un type, ni une vignette, ni un octet du contenu', async () => {
    const { vault, gateway, another } = await opened();
    await vault.library.add(secretFile());
    await vault.setOwnCode(FOLDER_CODE, 'DOCUMENT');
    await another().unlock('un-code-faux-9');
    const wire = gateway.seen.map((request) => `${request.path} ${JSON.stringify(request.json ?? {})} ${request.bytes === undefined ? '' : Buffer.from(request.bytes).toString('latin1')}`).join('\n');
    const base64 = (text: string) => Buffer.from(text).toString('base64').slice(0, 12);
    for (const secret of [CODE, FOLDER_CODE, 'un-code-faux-9', SECRET_NAME, SECRET_TEXT, 'application/pdf']) {
      expect(wire).not.toContain(secret);
      expect(wire).not.toContain(base64(secret));
    }
  });
});

describe('la phase', () => {
  const now = Date.parse('2026-12-24T10:00:00Z');
  const later = '2026-12-24T11:00:00Z';
  const cases = [
    [{ state: 'NONE' }, 'intro'],
    [{ state: 'ACTIVE', ready: false }, 'intro'],
    [{ state: 'ACTIVE', ready: true }, 'locked'],
    [{ state: 'ACTIVE', ready: true, lockedUntil: later }, 'paused'],
    [{ state: 'ACTIVE', ready: true, unlockRetryAt: later }, 'paused'],
    [{ state: 'DESTROYED' }, 'destroyed'],
  ] as const;
  for (const [status, kind] of cases) {
    test(`${JSON.stringify(status)} ⇒ ${kind}`, () => {
      expect(phaseOf(decodeStatus(status), false, now).kind).toBe(kind);
    });
  }

  test('une pause prime sur un coffre ouvert ; une ouverture interrompue, non', () => {
    expect(phaseOf(decodeStatus({ state: 'ACTIVE', ready: true, lockedUntil: later }), true, now).kind).toBe('paused');
    expect(phaseOf(decodeStatus({ state: 'ACTIVE', ready: true, unlockRetryAt: later }), true, now).kind).toBe('open');
  });
});

test('sortir termine le moteur OPAQUE : la mémoire où le code a transité part avec lui', async () => {
  let closed = 0;
  const { vault } = await kernelBench({ opaque: { ...opaqueEngine, close: () => void (closed += 1) } });
  await vault.leave();
  expect(closed).toBe(1);
});

test('un contenu déchiffré ne garde son type que s’il est une image, une vidéo ou un son ; le SVG et le HTML n’ont pas le leur', () => {
  expect(['image/png', 'video/mp4', 'audio/x-m4a'].map(shownType)).toEqual(['image/png', 'video/mp4', 'audio/x-m4a']);
  const active = ['image/svg+xml', 'IMAGE/SVG', 'text/html', 'application/pdf', 'application/xhtml+xml', 'image/png;text/html', 'image/png\ntext/html', ''];
  expect(new Set(active.map(shownType))).toEqual(new Set(['application/octet-stream']));
});
