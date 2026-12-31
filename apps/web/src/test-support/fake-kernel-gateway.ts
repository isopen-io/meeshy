import * as meEndpoints from '@meeshy/shared/api/endpoints/me';
import { kernelAttemptPolicy, kernelAttemptsBeforeNextConsequence, kernelNextFailureDestroys } from '@meeshy/shared/utils/kernel-attempt-policy';
import * as opaque from '@serenity-kit/opaque';

import type { KernelRequest, KernelResponse, KernelTransport } from '@/lib/kernel/kernel-transport';

import { createFakeKernelDeposits, type FakeKernelItem } from './fake-kernel-deposits';

/**
 * Une passerelle Kernel en mémoire, OPAQUE compris : le VRAI côté serveur de la bibliothèque, les mêmes routes, les mêmes
 * statuts. Elle garde la trace de tout ce qu'elle a reçu (`seen`) : c'est là que se prouve qu'aucun octet clair ne sort.
 */
type Json = Readonly<Record<string, unknown>>;
type Door = { readonly record: string; readonly wrappedKey: string; readonly recoveryKey?: string | undefined };
type Item = FakeKernelItem;

export type FakeKernelGatewayOptions = { readonly knowsTrial?: boolean; readonly now?: () => number; readonly served?: boolean; /** L'ajout sans code : fermé par défaut, comme en service. */ readonly deposits?: boolean; /** « Position dans les alertes » ; absente : une passerelle plus ancienne. */ readonly alertPosition?: boolean; /** Le dossier des éléments gardés ; faux : une passerelle plus ancienne. */ readonly kept?: boolean; /** Messages, publications et communautés peuvent avoir leur propre code (#26896) ; absente : une passerelle plus ancienne. */ readonly separates?: boolean; /** Une passerelle d'avant #26902 : elle compte les codes de dossier, et ne garde aucune copie. */ readonly recovers?: boolean; /** Ce compte peut exporter (#26949) : oui par défaut. */ readonly mayExport?: boolean };

const identifiers = { server: 'meeshy-kernel' };
const CATEGORIES = ['IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO'] as const;
const SEPARATES = ['KEPT_MESSAGE', 'KEPT_POST', 'KEPT_COMMUNITY'] as const;
const isSeparate = (value: unknown): value is (typeof SEPARATES)[number] => SEPARATES.some((folder) => folder === value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export async function createFakeKernelGateway(options: FakeKernelGatewayOptions = {}) {
  await opaque.ready;
  const serverSetup = opaque.server.createSetup();
  const now = options.now ?? Date.now;
  const seen: KernelRequest[] = [];
  const doors = new Map<string, Door>();
  const inherited = new Map<string, string>();
  const items = new Map<string, Item>();
  const logins = new Map<string, { readonly target: string; readonly state: string }>();
  const sessions = new Set<string>();
  /** Les dossiers à part que chaque session a ouverts avec leur code. */
  const opened = new Map<string, ReadonlySet<string>>();
  const separateKeys = new Map<string, string>();
  const overrides = new Map<string, () => Promise<KernelResponse> | KernelResponse>();
  let state: 'NONE' | 'ACTIVE' | 'DESTROYED' = 'NONE';
  let codeKind: unknown;
  let alertPosition: unknown = options.alertPosition;
  let failures = 0;
  let lockedUntil: number | null = null;
  let serial = 0;
  let password = 'mot-de-passe';
  let keptKey: string | null = null;
  const servesKept = options.kept !== false;
  const recovers = options.recovers !== false;
  const recoverable = (folder: string): Json => (recovers && doors.has(folder) ? { recoverable: Boolean(doors.get(folder)?.recoveryKey) } : {});
  const servesSeparates = servesKept && options.separates === true;
  const exists = (folder: string): boolean => doors.has(folder) || separateKeys.has(folder);
  const isShut = (folder: string, session: string | null | undefined): boolean => isSeparate(folder) && doors.has(folder) && opened.get(session ?? '')?.has(folder) !== true;
  const open = (folder: string, session: string | null | undefined): void => void opened.set(session ?? '', new Set([...(opened.get(session ?? '') ?? []), folder]));
  const separateRows = (): readonly Json[] =>
    SEPARATES.filter(exists).map((folder) => (doors.has(folder) ? { folder, mode: 'OWN_CODE', wrappedKey: null, ...recoverable(folder) } : { folder, mode: 'INHERITED', wrappedKey: separateKeys.get(folder) }));

  const reply = (status: number, body: Json): KernelResponse => ({ status, body: new TextEncoder().encode(JSON.stringify(body)) });
  const ok = (data: unknown, extra: Json = {}): KernelResponse => reply(200, { success: true, data, ...extra });
  const no = (status: number, code: string, details: Json = {}): KernelResponse => reply(status, { success: false, error: code, code, ...details });
  const absent = ({ method, path }: KernelRequest): KernelResponse => reply(404, { message: `Route ${method}:${path} not found`, error: 'Not Found', statusCode: 404 });
  const id = (prefix: string): string => `${prefix}${String(++serial)}`;

  const deposits = createFakeKernelDeposits({ items, sessions, ok, no, id, at: () => new Date(now() + serial).toISOString(), active: () => state === 'ACTIVE' });
  const isKept = ({ state: held }: Item): boolean => held !== 'PENDING';

  const register = (target: string, request: unknown): string =>
    opaque.server.createRegistrationResponse({ serverSetup, userIdentifier: `vault:${target}`, registrationRequest: text(request) }).registrationResponse;
  const login = (target: string, record: string, request: unknown) =>
    opaque.server.startLogin({ serverSetup, userIdentifier: `vault:${target}`, registrationRecord: record, startLoginRequest: text(request), identifiers });
  const proves = (serverLoginState: string, finishLoginRequest: unknown): boolean => {
    try {
      opaque.server.finishLogin({ serverLoginState, finishLoginRequest: text(finishLoginRequest), identifiers });
      return true;
    } catch {
      return false;
    }
  };

  const countIn = (folder: string): number => [...items.values()].filter((item) => isKept(item) && item.json.category === folder).length;

  const status = (): Json => {
    const next = kernelAttemptsBeforeNextConsequence(failures);
    return {
      state,
      ready: state === 'ACTIVE',
      consecutiveFailures: failures,
      lockedUntil: lockedUntil === null ? null : new Date(lockedUntil).toISOString(),
      attemptsBeforeNextConsequence: next.attempts,
      nextConsequence: next.consequence,
      nextPauseMs: next.lockForMs,
      nextFailureDestroys: kernelNextFailureDestroys(failures),
      codeKind,
      vaultId: 'vault-1',
      epoch: 1,
      alertPosition,
      mayExport: options.mayExport !== false,
      ...(state === 'DESTROYED' ? { destroyedAt: new Date(now()).toISOString(), reason: failures >= 10 ? 'FAILURES' : 'REQUEST' } : {}),
      categories: CATEGORIES.map((category) => ({
        category,
        mode: doors.has(category) ? 'OWN_CODE' : 'INHERITED',
        itemCount: countIn(category),
        ...recoverable(category),
      })),
      ...(servesKept ? { supportedFolders: ['KEPT', ...(servesSeparates ? SEPARATES : [])] } : {}),
      ...(servesKept && state === 'ACTIVE' ? { folders: [{ folder: 'KEPT', ready: keptKey !== null, itemCount: countIn('KEPT') }, ...separateRows().map(({ wrappedKey: _, folder, ...row }) => ({ ...row, folder, ready: true, itemCount: countIn(text(folder)) }))] } : {}),
      ...(options.deposits === true && state === 'ACTIVE' ? deposits.status() : {}),
    };
  };

  const erase = (): void => {
    state = 'DESTROYED';
    [doors, inherited, items, logins, separateKeys, opened].forEach((map) => map.clear());
    sessions.clear();
    keptKey = null;
  };

  /** Seul le code du Kernel se compte (#26902). */
  const wrong = (target: string): KernelResponse => {
    if (recovers && target !== 'VAULT')
      return no(400, 'KERNEL_WRONG_CODE', { consecutiveFailures: 0, lockedUntil: null, destroyed: false, attemptsBeforeNextConsequence: 3, nextFailureDestroys: false });
    failures += 1;
    const outcome = kernelAttemptPolicy(failures);
    lockedUntil = outcome.lockForMs > 0 ? now() + outcome.lockForMs : null;
    if (outcome.destroy) erase();
    return no(400, 'KERNEL_WRONG_CODE', {
      consecutiveFailures: failures,
      lockedUntil: lockedUntil === null ? null : new Date(lockedUntil).toISOString(),
      destroyed: outcome.destroy,
      attemptsBeforeNextConsequence: outcome.destroy ? 0 : kernelAttemptsBeforeNextConsequence(failures).attempts,
      nextFailureDestroys: kernelNextFailureDestroys(failures),
    });
  };

  const grant = (target: string, session?: string | null, recover?: string): Json => {
    const copy = recover === undefined ? undefined : doors.get(recover)?.recoveryKey;
    const token = (target === 'VAULT' && recover === undefined) || session === null || session === undefined ? id('session-') : session;
    sessions.add(token);
    return {
      sessionToken: token,
      expiresAt: new Date(now() + 15 * 60_000).toISOString(),
      epoch: 1,
      target,
      ...(target === 'VAULT' ? { wrappedMasterKey: doors.get('VAULT')?.wrappedKey } : {}),
      categories:
        target === 'VAULT'
          ? CATEGORIES.map((category) => (doors.has(category) ? { category, mode: 'OWN_CODE' } : { category, mode: 'INHERITED', wrappedKey: inherited.get(category) }))
          : isSeparate(target)
            ? []
            : [{ category: target, mode: 'OWN_CODE', wrappedKey: doors.get(target)?.wrappedKey, ...recoverable(target) }],
      ...(copy === undefined ? {} : { recovery: { folder: recover, recoveryKey: copy } }),
      ...(target === 'VAULT' && keptKey !== null ? { folders: [{ folder: 'KEPT', wrappedKey: keptKey }, ...separateRows()] } : {}),
      ...(isSeparate(target) ? { folders: [{ folder: target, mode: 'OWN_CODE', wrappedKey: doors.get(target)?.wrappedKey, ...recoverable(target) }] } : {}),
      ...(options.deposits === true ? { deposit: deposits.grant() } : {}),
    };
  };

  const setup = (step: string, body: Json, request: KernelRequest): KernelResponse => {
    if (state === 'ACTIVE') return no(409, 'KERNEL_VAULT_EXISTS');
    if (step === 'start') return ok({ registrationResponse: register('VAULT', body.registrationRequest), epoch: 1 });
    if (step === 'trial') {
      if (options.knowsTrial === false) return absent(request);
      const { serverLoginState, loginResponse } = login('VAULT', text(body.registrationRecord), body.startLoginRequest);
      return ok({ wrappedKey: body.wrappedMasterKey, loginResponse, trialToken: serverLoginState, categories: body.categories });
    }
    const proof = body.proof as Json | undefined;
    if (options.knowsTrial !== false && !proves(text(proof?.trialToken), proof?.finishLoginRequest)) return no(400, 'KERNEL_INVALID_INPUT');
    state = 'ACTIVE';
    failures = 0;
    lockedUntil = null;
    codeKind = body.codeKind;
    doors.set('VAULT', { record: text(body.registrationRecord), wrappedKey: text(body.wrappedMasterKey) });
    (body.categories as readonly Json[]).forEach((row) => inherited.set(text(row.category), text(row.wrappedKey)));
    return ok(grant('VAULT'));
  };

  const unlock = (step: string, body: Json, session?: string | null): KernelResponse => {
    if (step === 'start') {
      if (state === 'DESTROYED') return no(410, 'KERNEL_VAULT_DESTROYED');
      if (lockedUntil !== null && lockedUntil > now()) return no(423, 'KERNEL_LOCKED', { lockedUntil: new Date(lockedUntil).toISOString(), consecutiveFailures: failures });
      const target = text(body.target);
      const door = doors.get(target);
      if (door === undefined) return no(400, 'KERNEL_CATEGORY_NOT_OWN_CODE');
      const { serverLoginState, loginResponse } = login(target, door.record, body.startLoginRequest);
      const loginId = id('login-');
      logins.set(loginId, { target, state: serverLoginState });
      return ok({ loginId, loginResponse, expiresAt: new Date(now() + 60_000).toISOString() });
    }
    const pending = logins.get(text(body.loginId));
    logins.delete(text(body.loginId));
    if (pending === undefined) return no(409, 'KERNEL_NO_ATTEMPT');
    if (step === 'abort' || !proves(pending.state, body.finishLoginRequest)) return wrong(pending.target);
    const recover = recovers && pending.target === 'VAULT' && typeof body.recover === 'string' ? body.recover : undefined;
    if ((pending.target !== 'VAULT' || recover !== undefined) && !sessions.has(session ?? '')) return no(403, 'KERNEL_SESSION_REQUIRED');
    if (pending.target === 'VAULT' || !recovers) {
      failures = 0;
      lockedUntil = null;
    }
    [pending.target, recover].filter(isSeparate).forEach((folder) => open(folder, session));
    return ok(grant(pending.target, session, recover));
  };

  const code = (step: string, body: Json, request: KernelRequest): KernelResponse => {
    const target = text(body.target);
    if (isSeparate(target) && !exists(target)) return no(400, 'KERNEL_INVALID_INPUT');
    if (isShut(target, request.session)) return no(403, 'KERNEL_SESSION_REQUIRED', { category: target });
    if (step === 'start') return ok({ registrationResponse: register(target, body.registrationRequest) });
    if (step === 'trial') {
      if (options.knowsTrial === false) return absent(request);
      if (body.mode === 'INHERITED' && target !== 'VAULT') return ok({ wrappedKey: body.wrappedKey, loginResponse: '', trialToken: 'returned' });
      const { serverLoginState, loginResponse } = login(target, text(body.registrationRecord), body.startLoginRequest);
      return ok({ wrappedKey: body.wrappedKey, loginResponse, trialToken: serverLoginState });
    }
    if (target !== 'VAULT' && body.mode === 'INHERITED') {
      doors.delete(target);
      (isSeparate(target) ? separateKeys : inherited).set(target, text(body.wrappedKey));
      return ok(status());
    }
    doors.set(target, { record: text(body.registrationRecord), wrappedKey: text(body.wrappedKey), ...(recovers && target !== 'VAULT' && typeof body.recoveryKey === 'string' ? { recoveryKey: body.recoveryKey } : {}) });
    if (isSeparate(target)) {
      separateKeys.delete(target);
      open(target, request.session);
    }
    if (target === 'VAULT') codeKind = body.codeKind;
    return ok(status());
  };

  /** Comme la vraie : les deux dossiers ouverts, cinquante lignes au plus, et ce qui n'a pas bougé n'est pas nommé. */
  const move = ({ from, to, items: rows }: Json, session: string | null | undefined): KernelResponse => {
    const asked = Array.isArray(rows) ? (rows as readonly Json[]) : [];
    const isFolder = (folder: unknown): boolean => (folder === 'KEPT' ? keptKey !== null : isSeparate(folder) && exists(folder));
    if (!isFolder(from) || !isFolder(to) || from === to || asked.length === 0 || asked.length > 50) return no(400, 'KERNEL_INVALID_INPUT');
    const shut = [text(from), text(to)].find((folder) => isShut(folder, session));
    if (shut !== undefined) return no(403, 'KERNEL_SESSION_REQUIRED', { category: shut });
    const lies = (id: unknown, folder: unknown): boolean => items.get(text(id))?.json.category === folder && items.get(text(id))?.json.wrappedDek !== undefined;
    const already = asked.filter(({ id }) => lies(id, to)).map(({ id }) => id);
    const moved = asked.filter(({ id }) => lies(id, from));
    moved.forEach(({ id, wrappedDek }) => {
      const item = items.get(text(id));
      if (item !== undefined) items.set(item.id, { ...item, json: { ...item.json, category: to, wrappedDek } });
    });
    return ok({ moved: moved.map(({ id }) => id), already });
  };

  const itemRoute = (request: KernelRequest, rest: string, query: URLSearchParams): KernelResponse => {
    const [itemId = '', verb, index] = rest.split('/').filter(Boolean);
    if (itemId === '' && request.method === 'POST') {
      if (isSeparate(request.json?.category)) return no(400, 'KERNEL_INVALID_INPUT');
      if (request.json?.category === 'KEPT' && keptKey === null) return no(404, 'KERNEL_FOLDER_NOT_READY');
      const found = [...items.values()].find((item) => item.json.clientItemId === request.json?.clientItemId);
      const isReplaced = found?.state === 'PENDING' && found.json.depositSeal !== undefined;
      if (isReplaced) items.delete(found.id);
      const known = isReplaced ? undefined : found;
      const item = known ?? { id: id('item-'), json: request.json ?? {}, parts: new Map(), createdAt: new Date(now() + serial).toISOString(), state: 'PENDING' as const };
      items.set(item.id, item);
      return ok({ id: item.id, state: item.state });
    }
    if (itemId === 'move' && servesSeparates) return move(request.json ?? {}, request.session);
    if (itemId === '') {
      if (isShut(query.get('category') ?? '', request.session)) return no(403, 'KERNEL_SESSION_REQUIRED', { category: query.get('category') });
      const rows = [...items.values()].filter((item) => isKept(item) && item.json.category === query.get('category')).reverse();
      if (options.separates !== true) return ok(rows.map((item) => ({ ...item.json, id: item.id, createdAt: item.createdAt })), { pagination: { nextCursor: null, hasMore: false } });
      const from = Number(query.get('cursor') ?? 0);
      const until = from + Number(query.get('limit') ?? rows.length);
      return ok(rows.slice(from, until).map((item) => ({ ...item.json, id: item.id, createdAt: item.createdAt })), { pagination: { nextCursor: until < rows.length ? String(until) : null, hasMore: until < rows.length } });
    }
    const item = items.get(itemId);
    if (item === undefined) return no(404, 'NOT_FOUND');
    if (isShut(text(item.json.category), request.session)) return no(403, 'KERNEL_SESSION_REQUIRED', { category: item.json.category });
    if (verb === 'parts' && request.method === 'PUT') item.parts.set(Number(index), new Uint8Array(request.bytes ?? new Uint8Array()));
    else if (verb === 'parts') return { status: 200, body: item.parts.get(Number(index)) ?? new Uint8Array() };
    else if (verb === 'commit') item.state = 'COMMITTED';
    else if (request.method === 'DELETE') items.delete(itemId);
    return ok({ id: itemId, state: item.state });
  };

  const respond = (request: KernelRequest): KernelResponse => {
    const url = new URL(request.path, 'https://kernel.test');
    const route = url.pathname.replace(meEndpoints.kernel, '').replace(/^\//, '');
    const body = request.json ?? {};
    if (options.served === false) return absent(request);
    if (route === '') return ok(status());
    const [head = '', step = ''] = route.split('/');
    if (head === 'setup') return setup(step, body, request);
    if (head === 'unlock') return unlock(step, body, request.session);
    if (head === 'destroy') {
      if (body.password !== password) return no(400, 'INVALID_PASSWORD');
      erase();
      return ok({ destroyed: true });
    }
    if (head === 'lock') {
      sessions.delete(request.session ?? '');
      return ok({ locked: true });
    }
    if (head.startsWith('deposit')) return options.deposits === true ? deposits.respond(request, route, url.searchParams) : absent(request);
    if (!sessions.has(request.session ?? '')) return no(403, 'KERNEL_SESSION_REQUIRED');
    if (head === 'code') return code(step, body, request);
    if (head === 'alert-position') {
      alertPosition = body.enabled;
      return ok(status());
    }
    if (head === 'folders' && step === 'recovery') {
      const door = doors.get(text(body.folder));
      if (!recovers) return absent(request);
      if (door === undefined || door.wrappedKey !== body.wrappedKey) return no(400, 'KERNEL_INVALID_INPUT');
      doors.set(text(body.folder), { ...door, recoveryKey: door.recoveryKey ?? text(body.recoveryKey) });
      return ok({ folder: body.folder, recoverable: true });
    }
    if (head === 'folders' && servesKept) {
      if (isSeparate(body.folder)) {
        if (!servesSeparates) return no(400, 'KERNEL_INVALID_INPUT');
        if (!exists(body.folder)) separateKeys.set(body.folder, text(body.wrappedKey));
        return ok(separateRows().find(({ folder }) => folder === body.folder));
      }
      keptKey ??= text(body.wrappedKey);
      return ok({ folder: 'KEPT', wrappedKey: keptKey });
    }
    if (head === 'items') return itemRoute(request, route.slice('items'.length), url.searchParams);
    if (head === 'attempts') return ok([{ kind: 'KERNEL_UNLOCK_FAILED', success: false, at: new Date(now()).toISOString(), device: 'Firefox', location: 'Paris', ip: '10.0.x.x' }]);
    return absent(request);
  };

  const transport: KernelTransport = async (request) => {
    seen.push(request);
    const override = overrides.get(new URL(request.path, 'https://kernel.test').pathname);
    return override === undefined ? respond(request) : override();
  };

  return {
    transport,
    respond,
    seen,
    sessions,
    items,
    deposits,
    ok,
    refuse: no,
    /** Remplace la réponse d'une route, jusqu'à `restore`. */
    answer: (path: string, response: () => Promise<KernelResponse> | KernelResponse) => void overrides.set(path, response),
    restore: () => overrides.clear(),
    paths: () => seen.map(({ method, path }) => `${method} ${path.replace(meEndpoints.kernel, '')}`),
    failures: () => failures,
    /** Les ouvertures commencées que rien n'a conclues : la vraie passerelle les compte comme interrompues. */
    pendingLogins: () => logins.size,
    setFailures: (count: number) => {
      failures = count;
    },
    setPassword: (value: string) => {
      password = value;
    },
    state: () => state,
    keptKey: () => keptKey,
    /** Où est chaque élément, dans l'ordre où il est arrivé. */
    places: () => [...items.values()].map(({ json }) => json.category),
    /** Les clés des éléments de ce dossier ne s'ouvrent plus. */
    spoilKeys: (folder: string) => [...items.values()].filter(({ json }) => json.category === folder).forEach((item) => items.set(item.id, { ...item, json: { ...item.json, wrappedDek: 'A'.repeat(80) } })),
    recoveryKey: (folder: string) => doors.get(folder)?.recoveryKey,
    /** Ce dossier vient d'avant #26902, ou d'une app plus ancienne : il n'a pas de copie. */
    forgetRecovery: (folder: string, copy?: string) => void doors.set(folder, { ...(doors.get(folder) as Door), recoveryKey: copy }),
    setKeptKey: (value: string) => {
      keptKey = value;
    },
  };
}

export type FakeKernelGateway = Awaited<ReturnType<typeof createFakeKernelGateway>>;
