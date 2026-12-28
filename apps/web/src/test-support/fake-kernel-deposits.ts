import { createHash } from 'node:crypto';

import type { KernelRequest, KernelResponse } from '@/lib/kernel/kernel-transport';

type Json = Readonly<Record<string, unknown>>;
export type FakeKernelItem = { readonly id: string; readonly json: Json; readonly parts: Map<number, Uint8Array>; readonly createdAt: string; state: 'PENDING' | 'COMMITTED' | 'DEPOSITED' };

type Bench = {
  readonly items: Map<string, FakeKernelItem>;
  readonly sessions: ReadonlySet<string>;
  readonly ok: (data: unknown) => KernelResponse;
  readonly no: (status: number, code: string, details?: Json) => KernelResponse;
  readonly id: (prefix: string) => string;
  readonly at: () => string;
  readonly active: () => boolean;
};

const VAULT_ID = 'c'.repeat(24);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const keyIdOf = (publicKey: string): string => createHash('sha256').update(Buffer.from(publicKey, 'base64url')).digest('base64url');

/** L'ajout sans code vu de la passerelle (conception § 6.4) : les mêmes routes, les mêmes refus, la première paire gagne. */
export function createFakeKernelDeposits({ items, sessions, ok, no, id, at, active }: Bench) {
  const pairs = new Map<string, Json>();
  const tokens = new Map<string, string>();
  const setting = { requiresCode: false, settingSeal: null as string | null, settingVersion: 0 };
  const served = { available: true, vaultId: VAULT_ID, epoch: 1 };
  const waiting = (): readonly FakeKernelItem[] => [...items.values()].filter(({ state, json }) => state === 'DEPOSITED' && json.depositSeal !== undefined);

  const give = (itemId: string): KernelResponse => {
    const token = id('jeton-');
    tokens.set(itemId, token);
    return ok({ id: itemId, state: 'PENDING', depositToken: token });
  };

  const start = (body: Json): KernelResponse => {
    if (!served.available) return no(503, 'KERNEL_UNAVAILABLE');
    if (setting.requiresCode) return no(403, 'KERNEL_DEPOSIT_CODE_REQUIRED');
    if (body.epoch !== served.epoch || body.keyId !== pairs.get(text(body.folder))?.keyId) return no(409, 'KERNEL_DEPOSIT_KEY_MISMATCH');
    const known = [...items.values()].find(({ json }) => json.clientItemId === body.clientItemId);
    if (known !== undefined && known.state !== 'PENDING') return ok({ id: known.id, state: known.state });
    if (known !== undefined) return known.json.depositSeal === body.depositSeal ? give(known.id) : no(409, 'KERNEL_DEPOSIT_IN_PROGRESS');
    const { folder, keyId, epoch: _epoch, ...rest } = body;
    const item: FakeKernelItem = { id: id('item-'), json: { ...rest, category: folder, origin: 'deposit', depositKeyId: keyId, unreadable: false }, parts: new Map(), createdAt: at(), state: 'PENDING' };
    items.set(item.id, item);
    return give(item.id);
  };

  const underToken = (request: KernelRequest, itemId: string, verb: string | undefined, index: string | undefined): KernelResponse => {
    const item = items.get(itemId);
    if (item === undefined || item.state !== 'PENDING' || request.depositToken === undefined || tokens.get(itemId) !== request.depositToken) return no(403, 'KERNEL_DEPOSIT_TOKEN_INVALID');
    if (request.method === 'DELETE') items.delete(itemId);
    else if (setting.requiresCode) return no(403, 'KERNEL_DEPOSIT_CODE_REQUIRED');
    else if (verb === 'parts') item.parts.set(Number(index), new Uint8Array(request.bytes ?? new Uint8Array()));
    else item.state = 'DEPOSITED';
    if (item.state === 'DEPOSITED') tokens.delete(itemId);
    return ok({ id: itemId, state: item.state });
  };

  const underSession = (verb: string, request: KernelRequest, query: URLSearchParams): KernelResponse => {
    const body = request.json ?? {};
    if (verb === 'unconverted') {
      const rows = waiting().filter((row) => query.get('after') === null || Number(row.id.slice(5)) > Number(text(query.get('after')).slice(5)));
      return ok(rows.slice(0, Number(query.get('limit'))).map(({ id: itemId, json }) => ({ id: itemId, folder: json.category, clientItemId: json.clientItemId, depositSeal: json.depositSeal, depositKeyId: json.depositKeyId, unreadable: json.unreadable })));
    }
    const change = (itemId: string, next: (json: Json) => Json): void => {
      const item = waiting().find((row) => row.id === itemId);
      if (item !== undefined) items.set(itemId, { ...item, json: next(item.json) });
    };
    if (verb === 'convert') {
      (body.items as readonly Json[]).forEach((row) => change(text(row.id), ({ depositSeal: _seal, depositKeyId: _key, unreadable: _mark, ...json }) => ({ ...json, wrappedDek: row.wrappedDek })));
      (body.unreadable as readonly string[]).forEach((itemId) => change(itemId, (json) => ({ ...json, unreadable: true })));
      return ok({ converted: [], already: [] });
    }
    const gone = (body.ids as readonly string[]).filter((itemId) => waiting().some((row) => row.id === itemId && row.json.unreadable === true));
    gone.forEach((itemId) => items.delete(itemId));
    return ok({ discarded: gone });
  };

  const respond = (request: KernelRequest, route: string, query: URLSearchParams): KernelResponse => {
    const body = request.json ?? {};
    const [head, itemId = '', verb, index] = route.split('/');
    const isSession = head !== 'deposits' || ['convert', 'discard', 'unconverted'].includes(itemId);
    if (!active()) return no(404, 'KERNEL_NO_VAULT');
    if (isSession && !sessions.has(request.session ?? '')) return no(403, 'KERNEL_SESSION_REQUIRED');
    if (head === 'deposit-keys') {
      if (!served.available) return no(503, 'KERNEL_UNAVAILABLE');
      if (setting.requiresCode) return no(403, 'KERNEL_DEPOSIT_CODE_REQUIRED');
      const folder = text(body.folder);
      const created = !pairs.has(folder);
      if (created) pairs.set(folder, { folder, keyId: keyIdOf(text(body.publicKey)), publicKey: body.publicKey, sealedPrivateKey: body.sealedPrivateKey });
      return ok({ ...pairs.get(folder), created });
    }
    if (head === 'deposit-setting') {
      if (Number(body.version) <= setting.settingVersion) return no(409, 'KERNEL_DEPOSIT_SETTING_CONFLICT', setting);
      Object.assign(setting, { requiresCode: body.requiresCode, settingSeal: body.settingSeal, settingVersion: body.version });
      return ok(setting);
    }
    if (isSession) return underSession(itemId, request, query);
    return itemId === '' ? start(body) : underToken(request, itemId, verb, index);
  };

  return {
    pairs,
    setting,
    served,
    tokens,
    respond,
    status: (): Json => ({
      vaultId: served.vaultId,
      epoch: served.epoch,
      deposit: { available: served.available, requiresCode: setting.requiresCode, settingVersion: setting.settingVersion, unconverted: waiting().length, folders: [...pairs.values()].map(({ folder, keyId }) => ({ folder, keyId })) },
    }),
    grant: (): Json => ({ vaultId: served.vaultId, epoch: served.epoch, ...setting, keys: [...pairs.values()] }),
  };
}

export type FakeKernelDeposits = ReturnType<typeof createFakeKernelDeposits>;
