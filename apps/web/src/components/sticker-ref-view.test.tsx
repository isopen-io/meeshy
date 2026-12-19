import { readFileSync } from 'node:fs';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { readStickerPackRevision, type StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import type { StickerRef } from '@meeshy/shared/types/sticker-ref';

import type { StickerRevisionStore } from '@/lib/sticker-store/revisions';
import type { UserStickerGrants } from '@/lib/sticker-store/user-stickers';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { StickerRefView } from './sticker-ref-view';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

const vectors = JSON.parse(
  readFileSync(new URL('../../../../packages/shared/fixtures/sticker-pack-revision/sticker-pack-revision.vectors.json', import.meta.url), 'utf8'),
) as { readonly base: unknown };

/** Le manifeste de base des vecteurs ; la carte y est servie en WebP pour qu'un `<img>` la peigne sous ses zones. */
const revision = (): StickerPackRevision => {
  const reading = readStickerPackRevision(vectors.base);
  if (!reading.ok) throw new Error('le manifeste de base des vecteurs doit se lire');
  const items = reading.revision.items.map((item) =>
    item.key === 'carte' ? { ...item, variants: [{ lang: '*' as const, format: 'webp' as const, sha256: 'f'.repeat(64), bytes: 1024 }] } : item,
  );
  return { ...reading.revision, items };
};

const storeOf = (served: StickerPackRevision | null): StickerRevisionStore & { readonly loads: number } => {
  let loads = 0;
  return {
    get loads() {
      return loads;
    },
    peek: () => undefined,
    load: async () => {
      loads += 1;
      return served;
    },
  };
};

const noGrants: UserStickerGrants = { peek: () => undefined, load: async () => null, clear: () => {} };

const FALLBACK = <span data-test-fallback>🌙</span>;

async function mount(reference: Exclude<StickerRef, { readonly kind: 'emoji' }>, options: { readonly store?: StickerRevisionStore; readonly grants?: UserStickerGrants; readonly prism?: readonly string[] } = {}) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root?.render(
      <StickerRefView
        reference={reference}
        side={160}
        alt="Sticker"
        fallback={FALLBACK}
        revisions={options.store ?? storeOf(revision())}
        userGrants={options.grants ?? noGrants}
        prism={options.prism ?? ['fr']}
      />,
    );
  });
  await act(async () => {});
  return container;
}

describe('un sticker de pack s’affiche par sa référence (#23218)', () => {
  test('la variante du Prisme est peinte depuis le magasin des actifs, dans un cadre qui coupe ce qui déborde', async () => {
    const host = await mount({ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'bonne-nuit', alt: '🌙' });
    const frame = host.querySelector<HTMLElement>('[data-sticker-ref="pack"]');
    expect(frame?.getAttribute('data-sticker-format')).toBe('webp');
    expect(frame?.style.overflow).toBe('hidden');
    expect(host.querySelector('img')?.getAttribute('src')).toContain('/api/v1/pack-assets/e0c4247be6281c0d.webp');
    expect(host.querySelector('[data-test-fallback]')).toBeNull();
  });

  test('TÉMOIN DE RANG 2 : sans variante allemande, l’anglais du prisme est servi, pas la variante neutre', async () => {
    const host = await mount({ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'bonne-nuit', alt: '🌙' }, { prism: ['de', 'en'] });
    expect(host.querySelector('img')?.getAttribute('src')).toContain('/982b480e403a0e1f.webp');
  });

  test('les textes de la référence s’écrivent dans les zones ; une zone arabe garde son texte, une clé étrangère ne s’écrit pas', async () => {
    const host = await mount({ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'carte', alt: '💌', slots: { prenom: 'عائشة', intrus: 'INTRUS' } });
    const zones = host.querySelector('[data-sticker-ref-zones]');
    expect(zones?.textContent).toContain('عائشة');
    expect(zones?.textContent).toContain('12/12');
    expect(zones?.textContent).not.toContain('INTRUS');
  });

  test('manifeste injoignable ou item inconnu : le repli, sans indicateur d’attente', async () => {
    const absent = await mount({ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'bonne-nuit', alt: '🌙' }, { store: storeOf(null) });
    expect(absent.querySelector('[data-test-fallback]')).not.toBeNull();
    expect(absent.querySelector('[role="progressbar"],[aria-busy="true"]')).toBeNull();
  });

  test('un manifeste déjà en mémoire se peint au PREMIER rendu, sans réseau', async () => {
    const kept = revision();
    const store: StickerRevisionStore & { loads: number } = {
      loads: 0,
      peek: () => kept,
      load: async () => {
        store.loads += 1;
        return kept;
      },
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<StickerRefView reference={{ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'ronron', alt: '😺' }} side={160} alt="Sticker" fallback={FALLBACK} revisions={store} userGrants={noGrants} prism={['fr']} />);
    });
    expect(container.querySelector('[data-sticker-ref="pack"]')).not.toBeNull();
    await act(async () => {});
    expect(store.loads).toBe(0);
  });
});

describe('un sticker de bibliothèque et un média de fournisseur (#23218)', () => {
  test('bibliothèque : l’adresse SIGNÉE remise au lecteur', async () => {
    const grants: UserStickerGrants = { peek: () => undefined, load: async () => ({ url: 'https://gate.example/api/v1/stickers/file/jeton', width: 512, height: 512 }), clear: () => {} };
    const host = await mount({ kind: 'user', id: 'a'.repeat(32), alt: 'mon chat' }, { grants });
    expect(host.querySelector('[data-sticker-ref="user"]')?.getAttribute('aria-label')).toBe('mon chat');
    expect(host.querySelector('img')?.getAttribute('src')).toBe('https://gate.example/api/v1/stickers/file/jeton');
  });

  test('bibliothèque refusée (lecteur non autorisé) : le repli', async () => {
    const host = await mount({ kind: 'user', id: 'a'.repeat(32), alt: 'mon chat' });
    expect(host.querySelector('[data-test-fallback]')).not.toBeNull();
  });

  test('fournisseur : une carte titrée à SA proportion, tenue dans la bulle', async () => {
    const host = await mount({ kind: 'provider', provider: 'klipy', media: 'gif', slug: 'happy-dance-4Xa', title: 'Happy Dance', width: 480, height: 270 });
    const card = host.querySelector<HTMLElement>('[data-sticker-ref="provider"]');
    expect(card?.getAttribute('aria-label')).toBe('Happy Dance');
    expect(card?.style.width).toBe('160px');
    expect(card?.style.height).toBe('90px');
  });
});
