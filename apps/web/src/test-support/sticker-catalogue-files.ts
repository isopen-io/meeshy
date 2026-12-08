import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * LE VRAI CATALOGUE DE STICKERS, LU SUR LE DISQUE (#22809) — les témoins
 * cherchent dans les fichiers servis (`public/stickers/catalogue/`), jamais
 * dans une copie réduite : un mot-clé retiré ou mal traduit rougit ici.
 */
const PUBLIC = fileURLToPath(new URL('../../public/', import.meta.url));

export const readCatalogueFile = (path: string): string => readFileSync(join(PUBLIC, path), 'utf8');

export const catalogueFileFetch = async (path: string): Promise<unknown> => JSON.parse(readCatalogueFile(path));

/** Un `fetch` qui sert les fichiers du catalogue — à poser sur `globalThis.fetch` le temps d'un témoin. */
export const catalogueFetch = (async (input: RequestInfo | URL) => {
  const path = new URL(String(input), 'http://localhost/').pathname;
  if (!path.startsWith('/stickers/catalogue/')) return new Response(new Blob([new Uint8Array(4)], { type: 'image/png' }), { status: 200 });
  return new Response(readCatalogueFile(path), { status: 200, headers: { 'content-type': path.endsWith('.svg') ? 'image/svg+xml' : 'application/json' } });
}) as unknown as typeof fetch;
