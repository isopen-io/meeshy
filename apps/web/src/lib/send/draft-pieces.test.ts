import { describe, expect, test } from 'bun:test';

import { endToEndRegimeLedger } from '@/lib/end-to-end-regime-ledger';

import { pendingAttachmentOf, type PendingAttachment } from './attachments';
import type { ComposeProtection } from './compose-protection';
import type { DeviceRecords } from './device-records';
import {
  createDraftPiecesStore,
  draftPiecesIndexKey,
  draftPiecesRecordKey,
  DRAFT_PIECES_ACCOUNT_MAX_BYTES,
  DRAFT_PIECES_MAX_BYTES,
} from './draft-pieces';

/**
 * LE BROUILLON D'UNE CONVERSATION GARDE SES PIÈCES APRÈS UN RECHARGEMENT
 * (#24425, jumeau web de `MessageDraftMediaStore.swift`) — les octets EXACTS
 * choisis, dans leur ordre, sous la clé (lecteur, conversation), dans la base
 * des envois (`device-records.ts`) : jamais un troisième magasin.
 *
 * Un « rechargement » est ici un SECOND magasin ouvert sur les mêmes
 * enregistrements — ce que la page rechargée fait avec IndexedDB.
 */

type Rows = Map<string, unknown>;

const recordsOf = (rows: Rows = new Map()): DeviceRecords & { readonly rows: Rows } => ({
  rows,
  load: async (key) => rows.get(key),
  save: async (key, value) => {
    if (value === undefined) rows.delete(key);
    else rows.set(key, value);
  },
});

const quotaRefusing = (errorName = 'QuotaExceededError', rows: Rows = new Map()): DeviceRecords & { readonly rows: Rows } => ({
  rows,
  load: async (key) => rows.get(key),
  save: async (key, value) => {
    if (value !== undefined && key.startsWith('composer-draft-pieces:')) throw new DOMException('plein', errorName);
    if (value === undefined) rows.delete(key);
    else rows.set(key, value);
  },
});

const unavailable: DeviceRecords = {
  load: () => Promise.reject(new Error('IndexedDB indisponible')),
  save: () => Promise.reject(new Error('IndexedDB indisponible')),
};

const bytes = (...values: number[]) => new Uint8Array(values);
const photo = () => pendingAttachmentOf(new File([bytes(1, 2, 3, 4)], 'plage.jpg', { type: 'image/jpeg', lastModified: 11 }), { origin: 'imported' });
const notes = () => pendingAttachmentOf(new File([bytes(9, 8)], 'notes.pdf', { type: 'application/pdf', lastModified: 12 }), { origin: 'imported' });
const vocal = () =>
  pendingAttachmentOf(new File([bytes(7, 7, 7)], 'vocal.webm', { type: 'audio/webm', lastModified: 13 }), { durationMs: 4200, origin: 'captured', audioKind: 'voice' });

const OPEN = { protection: {} } as const;
const SEALED = 'c-chiffree';
const seal = (conversationId: string): void => endToEndRegimeLedger.getState().learnEndToEnd(conversationId, 1);

const contentOf = async (pieces: readonly PendingAttachment[]) => Promise.all(pieces.map(async (piece) => [...new Uint8Array(await piece.file.arrayBuffer())]));

describe('le brouillon d’une conversation garde ses pièces au rechargement (#24425)', () => {
  test('après rechargement, les pièces reviennent dans leur ordre, avec leurs octets exacts et leur provenance', async () => {
    const records = recordsOf();
    const pieces = [vocal(), photo(), notes()];

    expect(await createDraftPiecesStore({ records }).save('u_1', 'c-1', pieces, OPEN)).toBe('kept');
    const restored = await createDraftPiecesStore({ records }).load('u_1', 'c-1');

    expect(restored.map((piece) => piece.name)).toEqual(['vocal.webm', 'plage.jpg', 'notes.pdf']);
    expect(await contentOf(restored)).toEqual([[7, 7, 7], [1, 2, 3, 4], [9, 8]]);
    expect(restored.map((piece) => piece.file.type)).toEqual(['audio/webm', 'image/jpeg', 'application/pdf']);
    expect(restored.map((piece) => piece.kind)).toEqual(['audio', 'image', 'file']);
    expect(restored[0]).toMatchObject({ durationMs: 4200, origin: 'captured', audioKind: 'voice' });
    expect(restored[1]).toMatchObject({ origin: 'imported' });
  });

  test('ce qui est rangé est le FICHIER lui-même, jamais une copie ré-encodée', async () => {
    const records = recordsOf();
    const piece = photo();

    await createDraftPiecesStore({ records }).save('u_1', 'c-1', [piece], OPEN);

    expect(JSON.stringify([...records.rows.keys()])).toContain(draftPiecesRecordKey('u_1', 'c-1'));
    expect((records.rows.get(draftPiecesRecordKey('u_1', 'c-1')) as { readonly pieces: readonly { readonly file: File }[] }).pieces[0]?.file).toBe(piece.file);
  });

  test('chaque pièce restaurée reçoit une identité neuve, unique dans la sélection', async () => {
    const records = recordsOf();
    await createDraftPiecesStore({ records }).save('u_1', 'c-1', [photo(), notes()], OPEN);

    const restored = await createDraftPiecesStore({ records }).load('u_1', 'c-1');

    expect(new Set(restored.map((piece) => piece.localId)).size).toBe(2);
  });

  test('une sélection vidée — envoi, abandon, dernière pièce retirée — efface l’enregistrement', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records });
    await store.save('u_1', 'c-1', [photo()], OPEN);

    expect(await store.save('u_1', 'c-1', [], OPEN)).toBe('kept');

    expect(await createDraftPiecesStore({ records }).load('u_1', 'c-1')).toEqual([]);
    expect([...records.rows.keys()]).toEqual([]);
  });

  test('une pièce retirée ne ressuscite pas au rechargement', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records });
    const kept = notes();
    await store.save('u_1', 'c-1', [photo(), kept], OPEN);

    await store.save('u_1', 'c-1', [kept], OPEN);

    expect((await createDraftPiecesStore({ records }).load('u_1', 'c-1')).map((piece) => piece.name)).toEqual(['notes.pdf']);
  });

  test('un enregistrement illisible rend un brouillon sans pièce, jamais une erreur', async () => {
    const records = recordsOf(new Map([[draftPiecesRecordKey('u_1', 'c-1'), { v: 1, pieces: [{ file: 'pas un fichier' }] }]]));

    expect(await createDraftPiecesStore({ records }).load('u_1', 'c-1')).toEqual([]);
  });
});

describe('aucune pièce d’un compte ne reparaît sous un autre (#19626)', () => {
  test('le brouillon d’Ada ne se lit pas sous le compte de Bob, ni dans une autre conversation', async () => {
    const records = recordsOf();
    await createDraftPiecesStore({ records }).save('u_ada', 'c-1', [photo()], OPEN);

    const reloaded = createDraftPiecesStore({ records });

    expect(await reloaded.load('u_bob', 'c-1')).toEqual([]);
    expect(await reloaded.load('u_ada', 'c-2')).toEqual([]);
    expect((await reloaded.load('u_ada', 'c-1')).map((piece) => piece.name)).toEqual(['plage.jpg']);
  });

  test('la déconnexion d’Ada efface toutes ses pièces, et rien de celles de Bob', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records });
    await store.save('u_ada', 'c-1', [photo()], OPEN);
    await store.save('u_ada', 'c-2', [notes()], OPEN);
    await store.save('u_bob', 'c-1', [vocal()], OPEN);

    await store.forgetScope('u_ada');

    const reloaded = createDraftPiecesStore({ records });
    expect(await reloaded.load('u_ada', 'c-1')).toEqual([]);
    expect(await reloaded.load('u_ada', 'c-2')).toEqual([]);
    expect((await reloaded.load('u_bob', 'c-1')).map((piece) => piece.name)).toEqual(['vocal.webm']);
    expect([...records.rows.keys()].filter((key) => key.includes('u_ada'))).toEqual([]);
  });

  test('un lecteur qui n’est plus connecté n’écrit rien sous sa portée', async () => {
    const records = recordsOf();

    expect(await createDraftPiecesStore({ records, mayWrite: () => false }).save('u_ada', 'c-1', [photo()], OPEN)).toBe('unavailable');

    expect([...records.rows.keys()]).toEqual([]);
  });

  test('un rangement en vol qui s’exécute après un changement de compte ne touche pas au brouillon du compte quitté', async () => {
    const records = recordsOf();
    await createDraftPiecesStore({ records }).save('u_ada', 'c-1', [photo()], OPEN);

    const afterSwitch = createDraftPiecesStore({ records, mayWrite: (scope) => scope === 'u_bob' });

    expect(await afterSwitch.save('u_ada', 'c-1', [photo(), notes()], OPEN)).toBe('unavailable');

    expect((await createDraftPiecesStore({ records }).load('u_ada', 'c-1')).map((piece) => piece.name)).toEqual(['plage.jpg']);
    expect(records.rows.get(draftPiecesIndexKey('u_ada'))).toEqual({ 'c-1': 4 });
  });
});

describe('fail-closed : rien de durable pour le chiffré de bout en bout ni pour le protégé (#18991)', () => {
  test('une conversation fermée au clair n’écrit rien', async () => {
    seal(SEALED);
    const records = recordsOf();

    expect(await createDraftPiecesStore({ records }).save('u_1', SEALED, [photo()], OPEN)).toBe('withheld');

    expect([...records.rows.keys()]).toEqual([]);
  });

  test('une conversation SERVIE e2ee n’écrit rien, même avant que le registre l’ait apprise', async () => {
    const records = recordsOf();

    expect(await createDraftPiecesStore({ records }).save('u_1', 'c-servie', [photo()], { protection: {}, servedMode: 'e2ee' })).toBe('withheld');

    expect([...records.rows.keys()]).toEqual([]);
  });

  test('des pièces rangées en clair quittent le disque à la première écriture après la fermeture au clair', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records });
    await store.save('u_1', SEALED, [photo()], OPEN);
    seal(SEALED);

    await store.save('u_1', SEALED, [photo()], OPEN);

    expect([...records.rows.keys()]).toEqual([]);
  });

  test('à la lecture, une conversation fermée au clair ne rend rien et efface ce qui était rangé avant', async () => {
    const records = recordsOf();
    await createDraftPiecesStore({ records }).save('u_1', SEALED, [photo()], OPEN);
    seal(SEALED);

    expect(await createDraftPiecesStore({ records }).load('u_1', SEALED)).toEqual([]);

    expect([...records.rows.keys()]).toEqual([]);
  });

  test('à la lecture, une conversation SERVIE e2ee ne rend rien non plus', async () => {
    const records = recordsOf();
    await createDraftPiecesStore({ records }).save('u_1', 'c-servie', [photo()], OPEN);

    expect(await createDraftPiecesStore({ records }).load('u_1', 'c-servie', { servedMode: 'e2ee' })).toEqual([]);

    expect([...records.rows.keys()]).toEqual([]);
  });

  describe.each<readonly [string, ComposeProtection]>([
    ['vue unique', { viewOnce: true }],
    ['flou', { blurred: true }],
    ['éphémère', { ephemeralSeconds: 60 }],
    ['flamme-œil', { ephemeralSeconds: 0 }],
  ])('une composition protégée (%s)', (_label, protection) => {
    test('n’écrit rien et efface ce qui était rangé', async () => {
      const records = recordsOf();
      const store = createDraftPiecesStore({ records });
      await store.save('u_1', 'c-1', [photo()], OPEN);

      expect(await store.save('u_1', 'c-1', [photo()], { protection })).toBe('withheld');

      expect([...records.rows.keys()]).toEqual([]);
    });
  });

  test('CONTRASTE — un effet seulement décoratif ne protège rien : les pièces sont gardées', async () => {
    const records = recordsOf();

    expect(await createDraftPiecesStore({ records }).save('u_1', 'c-1', [photo()], { protection: { effectFlags: 1 } })).toBe('kept');
  });
});

describe('le magasin est BORNÉ, et ce qui ne tient pas est dit', () => {
  test('les bornes par défaut : 100 Mio par brouillon, 250 Mio par compte', () => {
    expect(DRAFT_PIECES_MAX_BYTES).toBe(100 * 1024 * 1024);
    expect(DRAFT_PIECES_ACCOUNT_MAX_BYTES).toBe(250 * 1024 * 1024);
  });

  test('un brouillon plus lourd que sa borne n’est pas rangé, et ce qui l’était ne revient pas', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records, limits: { draftBytes: 6, accountBytes: 100 } });
    await store.save('u_1', 'c-1', [photo()], OPEN);

    expect(await store.save('u_1', 'c-1', [photo(), notes(), vocal()], OPEN)).toBe('too-heavy');

    expect(await createDraftPiecesStore({ records }).load('u_1', 'c-1')).toEqual([]);
  });

  test('la borne du compte compte les AUTRES brouillons, et jamais deux fois le même', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records, limits: { draftBytes: 100, accountBytes: 8 } });
    expect(await store.save('u_1', 'c-1', [photo()], OPEN)).toBe('kept');
    expect(await store.save('u_1', 'c-1', [photo(), notes()], OPEN)).toBe('kept');

    expect(await store.save('u_1', 'c-2', [vocal()], OPEN)).toBe('too-heavy');
    expect(await store.save('u_2', 'c-2', [vocal()], OPEN)).toBe('kept');
  });

  test('un brouillon purgé rend sa place au compte', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records, limits: { draftBytes: 100, accountBytes: 6 } });
    await store.save('u_1', 'c-1', [photo()], OPEN);
    await store.save('u_1', 'c-1', [], OPEN);

    expect(await store.save('u_1', 'c-2', [photo()], OPEN)).toBe('kept');
  });

  test('le navigateur plein (QuotaExceededError) : dit, et rien de partiel ne reste', async () => {
    const records = quotaRefusing();

    expect(await createDraftPiecesStore({ records }).save('u_1', 'c-1', [photo()], OPEN)).toBe('too-heavy');

    expect([...records.rows.keys()].filter((key) => key.startsWith('composer-draft-pieces'))).toEqual([]);
  });

  test('le refus de place sous son nom historique (Firefox, `NS_ERROR_DOM_QUOTA_REACHED`) est un refus de place', async () => {
    const records = quotaRefusing('NS_ERROR_DOM_QUOTA_REACHED');

    expect(await createDraftPiecesStore({ records }).save('u_1', 'c-1', [photo()], OPEN)).toBe('too-heavy');

    expect([...records.rows.keys()].filter((key) => key.startsWith('composer-draft-pieces'))).toEqual([]);
  });

  test('sans IndexedDB (navigation privée) : rien n’est rangé, rien ne lève', async () => {
    const store = createDraftPiecesStore({ records: unavailable });

    expect(await store.save('u_1', 'c-1', [photo()], OPEN)).toBe('unavailable');
    expect(await store.load('u_1', 'c-1')).toEqual([]);
    await store.forgetScope('u_1');
  });

  test('l’index du compte suit ses brouillons', async () => {
    const records = recordsOf();
    const store = createDraftPiecesStore({ records });
    await store.save('u_1', 'c-1', [photo()], OPEN);

    expect(records.rows.get(draftPiecesIndexKey('u_1'))).toEqual({ 'c-1': 4 });
  });
});
