/**
 * @jest-environment node
 *
 * L'IMAGE D'APERÇU NE LIT QUE LE STOCKAGE, PAR UNE CLÉ (#21169) — jamais une
 * adresse qu'on irait chercher au dehors, jamais un fichier scellé, jamais un
 * fichier plus lourd que ce qu'un aperçu décode.
 */

import { describe, it, expect } from '@jest/globals';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { storageKeyOfMediaUrl, storedMediaImageLoader } from '../../../../../services/linkUnfurl/ogImage/storedImage';

const KEY = '2026/11/66f0c0ffee0000000000aaaa/plage_1080w.webp';

describe('La clé qu’une colonne de média désigne', () => {
  it('une clé datée, ou l’adresse de flux de la passerelle (relative ou absolue), décodée', () => {
    expect(storageKeyOfMediaUrl(KEY)).toBe(KEY);
    expect(storageKeyOfMediaUrl(`/api/v1/attachments/file/${encodeURIComponent(KEY)}`)).toBe(KEY);
    expect(storageKeyOfMediaUrl(`https://gate.meeshy.me/api/v1/attachments/file/${encodeURIComponent(KEY)}`)).toBe(KEY);
  });

  it('une adresse tierce, une remontée de dossier ou rien du tout n’ont pas de clé', () => {
    expect(storageKeyOfMediaUrl('https://cdn.exemple.org/plage.jpg')).toBeNull();
    expect(storageKeyOfMediaUrl(`/api/v1/attachments/file/${encodeURIComponent('../../etc/passwd')}`)).toBeNull();
    expect(storageKeyOfMediaUrl('/api/v1/attachments/file/%E0%A4%A')).toBeNull();
    expect(storageKeyOfMediaUrl(null)).toBeNull();
    expect(storageKeyOfMediaUrl('')).toBeNull();
  });
});

describe('Le chargeur', () => {
  const racine = () => {
    const root = mkdtempSync(path.join(tmpdir(), 'og-stored-'));
    mkdirSync(path.join(root, path.dirname(KEY)), { recursive: true });
    writeFileSync(path.join(root, KEY), Buffer.from('octets de l’image'));
    return root;
  };

  it('rend les octets du fichier que la clé désigne', async () => {
    const load = storedMediaImageLoader({ uploadRoot: racine(), mirror: null, atRest: null });
    expect((await load({ key: KEY, width: null, height: null }))?.toString()).toBe('octets de l’image');
  });

  it('un fichier absent, une clé dangereuse ou un fichier trop lourd : rien', async () => {
    const root = racine();
    const load = storedMediaImageLoader({ uploadRoot: root, mirror: null, atRest: null });
    expect(await load({ key: '2026/11/66f0c0ffee0000000000aaaa/absent.webp', width: null, height: null })).toBeNull();
    expect(await load({ key: '../secret', width: null, height: null })).toBeNull();
    const petit = storedMediaImageLoader({ uploadRoot: root, mirror: null, atRest: null }, 4);
    expect(await petit({ key: KEY, width: null, height: null })).toBeNull();
  });
});
