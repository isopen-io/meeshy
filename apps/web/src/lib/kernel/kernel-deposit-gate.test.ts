import { describe, expect, test } from 'bun:test';

import { depositBox } from '@/test-support/kernel-deposit-bench';

import { randomKey } from './kernel-crypto';
import { decideDeposit, pinnedKeyIds, sealUnder, type KernelDepositFacts } from './kernel-deposit-gate';
import { EMPTY_PIN, hardening, pinning } from './kernel-deposit-pin';
import { generateDepositPair } from './kernel-deposit-crypto';
import { createKernelProvenance } from './kernel-deposit-provenance';
import { decodeStatus } from './kernel-wire';

const VAULT = { vaultId: 'a'.repeat(24), epoch: 1 };
const NOW = Date.parse('2026-12-24T10:00:00Z');

async function facts() {
  const { pair } = await generateDepositPair(await depositBox(), 'IMAGE', VAULT, randomKey());
  const pin = pinning(EMPTY_PIN, { vault: VAULT, folder: 'IMAGE', publicKey: pair.publicKey });
  const deposit = { available: true, requiresCode: false, settingVersion: 1, unconverted: 0, folders: [{ folder: 'IMAGE', keyId: pair.keyId }] };
  const status = (changed: object = {}) => decodeStatus({ state: 'ACTIVE', ready: true, categories: [], ...VAULT, deposit, ...changed });
  const base: KernelDepositFacts = { folders: ['IMAGE'], started: [], status: status(), pin, keyIds: await pinnedKeyIds(pin), now: NOW };
  const reason = (changed: Partial<KernelDepositFacts>) => {
    const decision = decideDeposit({ ...base, ...changed });
    return decision.kind === 'deposit' ? 'deposit' : decision.reason;
  };
  return { base, pin, pair, deposit, status, reason };
}

describe('la porte de l’ajout sans code', () => {
  test('tout y est : l’ajout se fait sans code, sous l’épingle', async () => {
    const { base, pin } = await facts();
    expect(decideDeposit(base)).toEqual({ kind: 'deposit', pin });
  });

  test('la passerelle ne l’annonce pas, ou l’a fermé : le code', async () => {
    const { reason, status, deposit } = await facts();
    expect(reason({ status: status({ deposit: undefined }) })).toBe('unavailable');
    expect(reason({ status: status({ deposit: { ...deposit, available: false } }) })).toBe('unavailable');
    expect(reason({ status: status({ deposit: { ...deposit, folders: 'illisible', available: undefined } }) })).toBe('unavailable');
  });

  test('une clé, un coffre ou une époque servis qui ne sont pas ceux de l’épingle : le code', async () => {
    const { reason, status, deposit } = await facts();
    const other = await facts();
    expect(reason({ status: status({ deposit: other.deposit }) })).toBe('not-the-pinned-one');
    expect(reason({ status: status({ deposit: { ...deposit, folders: [] } }) })).toBe('not-the-pinned-one');
    expect(reason({ status: status({ vaultId: 'b'.repeat(24) }) })).toBe('not-the-pinned-one');
    expect(reason({ status: status({ epoch: 2 }) })).toBe('not-the-pinned-one');
    expect(reason({ keyIds: {} })).toBe('not-the-pinned-one');
  });

  test('ce que le navigateur sait suffit à refuser, sans état', async () => {
    const { reason, pin } = await facts();
    const session = createKernelProvenance();
    session.startsWithCode();
    expect(reason({ status: null, started: [session.current()] })).toBe('started-with-code');
    expect(reason({ status: null, pin: hardening(pin) })).toBe('code-required');
    expect(reason({ status: null, pin: null })).toBe('never-opened-here');
    expect(reason({ status: null, folders: [] })).toBe('never-opened-here');
    expect(reason({ status: null, folders: ['IMAGE', 'VIDEO'] })).toBe('never-opened-here');
    expect(reason({ status: null })).toBe('status-unknown');
  });

  test('un coffre détruit, inachevé ou en pause, ou le réglage servi : le code', async () => {
    const { reason, status, deposit } = await facts();
    expect(reason({ status: status({ state: 'DESTROYED' }) })).toBe('vault-not-ready');
    expect(reason({ status: status({ ready: false }) })).toBe('vault-not-ready');
    expect(reason({ status: status({ lockedUntil: new Date(NOW + 1000).toISOString() }) })).toBe('vault-not-ready');
    expect(reason({ status: status({ lockedUntil: new Date(NOW - 1000).toISOString() }) })).toBe('deposit');
    expect(reason({ status: status({ deposit: { ...deposit, requiresCode: true } }) })).toBe('code-required');
  });
});

describe('le sceau d’un élément', () => {
  test('le même à chaque essai tant que l’épingle l’accepte, un neuf sinon ; jamais après le code', async () => {
    const box = await depositBox();
    const { pin } = await facts();
    const provenance = createKernelProvenance();
    const item = () => ({ dek: randomKey(), folder: 'IMAGE' as const, clientItemId: 'ITEM-1', known: provenance.current() });
    const first = await sealUnder(box, pin, item());
    expect(provenance.startsWithDeposit(first)).toBe(true);
    expect(await sealUnder(box, pin, item())).toBe(first);
    const renewed = await sealUnder(box, (await facts()).pin, item());
    expect(renewed.value).not.toBe(first.value);
    provenance.startsWithCode();
    expect(provenance.startsWithDeposit(first)).toBe(false);
    expect(provenance.current()).toEqual({ kind: 'session' });
  });

  test('un dossier sans clé épinglée ne scelle rien', async () => {
    const { pin } = await facts();
    expect(await sealUnder(await depositBox(), pin, { dek: randomKey(), folder: 'VIDEO', clientItemId: 'ITEM-1', known: { kind: 'none' } }).catch(() => 'refusé')).toBe('refusé');
  });
});
