import { readFileSync } from 'node:fs';

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ProviderMediaStore } from '@/lib/stickers/provider-media';
import { readStickerPackRevision, type StickerPackRevision } from '@meeshy/shared/types/sticker-pack-revision';
import type { StickerRef } from '@meeshy/shared/types/sticker-ref';

import { sharedLottieBytes } from '@/lib/lottie/bytes-cache';
import type { StickerRevisionStore } from '@/lib/sticker-store/revisions';
import type { UserStickerGrants } from '@/lib/sticker-store/user-stickers';
import { stickerFilmOf } from '@/lib/stickers/sticker-ref-film';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubReducedMotion } from '@/test-support/match-media';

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

/** Un arbre laissé monté reste abonné à la session et rougit les fichiers suivants : on démonte avant chaque montage aussi. */
const unmount = async () => {
  await act(async () => root?.unmount());
  container?.remove();
  root = null;
  container = null;
};

afterEach(unmount);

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

async function mount(reference: Exclude<StickerRef, { readonly kind: 'emoji' }>, options: { readonly store?: StickerRevisionStore; readonly grants?: UserStickerGrants; readonly prism?: readonly string[]; readonly providerMedia?: ProviderMediaStore } = {}) {
  await unmount();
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
        providerMedia={options.providerMedia ?? { peek: () => null, load: async () => null, clear: () => {} }}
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

  test('le lecteur d’écran entend le TITRE dans la langue du lecteur, pas l’emoji (#26534)', async () => {
    const named = async (key: string, prism: readonly string[], slots?: Readonly<Record<string, string>>) => {
      const host = await mount({ kind: 'pack', pack: 'chats-mignons', rev: 3, key, alt: '🌙', ...(slots === undefined ? {} : { slots }) }, { prism });
      return host.querySelector('[data-sticker-ref="pack"]')?.getAttribute('aria-label');
    };
    expect(await named('bonne-nuit', ['fr'])).toBe('Sticker Bonne nuit');
    expect(await named('bonne-nuit', ['de', 'en'])).toBe('Sticker Good night');
    expect(await named('ronron', ['de'])).toBe('Sticker Ronron');
    expect(await named('carte', ['fr'], { prenom: 'عائشة' })).toBe('Sticker Carte, عائشة, 12/12');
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

  const DANCE = { kind: 'provider', provider: 'klipy', media: 'gif', slug: 'happy-dance-4Xa', title: 'Happy Dance', width: 480, height: 270 } as const;
  const CDN = 'https://static.klipy.com/happy-sm.webp';

  test('fournisseur : le GIF se DESSINE depuis le CDN de KLIPY, à la place de sa carte (#26642)', async () => {
    const host = await mount(DANCE, { providerMedia: { peek: () => undefined, load: async () => ({ url: CDN, width: 220, height: 124 }), clear: () => {} } });
    const image = host.querySelector('[data-sticker-ref="provider"] img');
    expect(image?.getAttribute('src')).toBe(CDN);
    expect(host.querySelector('[data-sticker-ref="provider"]')?.getAttribute('aria-label')).toBe('Happy Dance');

    await act(async () => void image?.dispatchEvent(new Event('error')));
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('[data-sticker-ref="provider"]')?.textContent).toContain('Happy Dance');
  });

  test('fournisseur : pendant la lecture, la place est tenue, sans carte ni image', async () => {
    const host = await mount(DANCE, { providerMedia: { peek: () => undefined, load: () => new Promise(() => {}), clear: () => {} } });
    expect(host.querySelector('[data-sticker-ref="provider"]')).toBeNull();
    expect(host.querySelector<HTMLElement>('[data-sticker-ref-pending]')?.style.height).toBe('90px');
  });
});

describe('un sticker par référence ne passe pas par son repli en attendant (#26350)', () => {
  const never = <T,>(): Promise<T> => new Promise<T>(() => {});
  const MIAOU = { kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'miaou', alt: '🐱' } as const;
  /** Le manifeste de base, où le film de « miaou » porte l'empreinte donnée : chaque témoin a la sienne dans le cache partagé. */
  const withFilm = (sha256: string): { readonly store: StickerRevisionStore; readonly key: string } => {
    const kept = revision();
    const served: StickerPackRevision = {
      ...kept,
      items: kept.items.map((item) => (item.key === 'miaou' ? { ...item, variants: [{ lang: '*' as const, format: 'lottie' as const, sha256, bytes: 2 }] } : item)),
    };
    return { store: { peek: () => served, load: async () => served }, key: stickerFilmOf({ src: `${sha256.slice(0, 16)}.lottie`, sha256, bytes: 2 }).key };
  };
  const FILM = new Uint8Array([123, 125]);
  const renderNow = (node: React.ReactNode): HTMLDivElement => {
    const host = document.createElement('div');
    container = host;
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => {
      root?.render(node);
    });
    return host;
  };

  test('manifeste en cours de lecture : la place est tenue à la taille du sticker, sans repli', async () => {
    const store: StickerRevisionStore = { peek: () => undefined, load: () => never() };
    const host = await mount({ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'bonne-nuit', alt: '🌙' }, { store });
    expect(host.querySelector('[data-test-fallback]')).toBeNull();
    const held = host.querySelector<HTMLElement>('[data-sticker-ref-pending]');
    expect(held?.style.width).toBe('160px');
    expect(held?.getAttribute('aria-label')).toBe('Sticker');
    expect(host.querySelector('[role="progressbar"],[aria-busy="true"]')).toBeNull();
  });

  test('l’hôte peut tenir la place par son propre dessin d’attente', async () => {
    const store: StickerRevisionStore = { peek: () => undefined, load: () => never() };
    const host = renderNow(
      <StickerRefView reference={MIAOU} side={160} alt="Sticker" fallback={FALLBACK} pending={<span data-test-pending />} revisions={store} userGrants={noGrants} prism={['fr']} />,
    );
    expect(host.querySelector('[data-test-pending]')).not.toBeNull();
    expect(host.querySelector('[data-test-fallback]')).toBeNull();
  });

  test('film en cours de chargement : la place est tenue, sans repli', async () => {
    const { store, key } = withFilm('d'.repeat(64));
    void sharedLottieBytes(key, () => never())();
    const host = renderNow(<StickerRefView reference={MIAOU} side={160} alt="Sticker" fallback={FALLBACK} revisions={store} userGrants={noGrants} prism={['fr']} />);
    await act(async () => {});
    expect(host.querySelector('[data-test-fallback]')).toBeNull();
    expect(host.querySelector('[data-sticker-ref-pending]')).not.toBeNull();
  });

  test('film déjà en mémoire : il se monte au PREMIER rendu, et à chaque nouveau montage', async () => {
    const { store, key } = withFilm('a'.repeat(64));
    await sharedLottieBytes(key, async () => FILM)();
    const first = renderNow(<StickerRefView reference={MIAOU} side={160} alt="Sticker" fallback={FALLBACK} revisions={store} userGrants={noGrants} prism={['fr']} />);
    expect(first.querySelector('[data-sticker-format="lottie"]')).not.toBeNull();
    expect(first.querySelector('[data-sticker-ref-pending]')).toBeNull();
    await act(async () => root?.unmount());
    first.remove();
    const again = renderNow(<StickerRefView reference={MIAOU} side={160} alt="Sticker" fallback={FALLBACK} revisions={store} userGrants={noGrants} prism={['fr']} />);
    expect(again.querySelector('[data-sticker-format="lottie"]')).not.toBeNull();
    await act(async () => {});
  });

  test('sous « Réduire les animations », un film garde son cadre et son image arrêtée, pas le repli', async () => {
    const restore = stubReducedMotion(true);
    try {
      const { store, key } = withFilm('b'.repeat(64));
      await sharedLottieBytes(key, async () => FILM)();
      const host = await mount(MIAOU, { store });
      expect(host.querySelector('[data-test-fallback]')).toBeNull();
      expect(host.querySelector('[data-sticker-format="lottie"]')).not.toBeNull();
    } finally {
      restore();
    }
  });

  test('film illisible : le repli, une fois l’échec établi', async () => {
    const { store } = withFilm('c'.repeat(64));
    const served = globalThis.fetch;
    globalThis.fetch = (async () => new Response(null, { status: 404 })) as unknown as typeof fetch;
    try {
      const host = await mount(MIAOU, { store });
      await act(async () => {});
      expect(host.querySelector('[data-test-fallback]')).not.toBeNull();
      expect(host.querySelector('[data-sticker-ref-pending]')).toBeNull();
    } finally {
      globalThis.fetch = served;
    }
  });

  test('bibliothèque : tant que l’adresse signée n’est pas remise, la place est tenue, sans repli', async () => {
    const grants: UserStickerGrants = { peek: () => undefined, load: () => never(), clear: () => {} };
    const host = await mount({ kind: 'user', id: 'a'.repeat(32), alt: 'mon chat' }, { grants });
    expect(host.querySelector('[data-test-fallback]')).toBeNull();
    expect(host.querySelector('[data-sticker-ref-pending]')).not.toBeNull();
  });

  test('une vue réutilisée pour une autre référence ne montre pas le repli de la précédente', async () => {
    const kept = revision();
    const store: StickerRevisionStore = { peek: (pack) => (pack === 'chats-mignons' ? kept : undefined), load: (pack) => (pack === 'chats-mignons' ? Promise.resolve(kept) : never()) };
    const host = renderNow(<StickerRefView reference={{ kind: 'pack', pack: 'chats-mignons', rev: 3, key: 'ronron', alt: '😺' }} side={160} alt="Sticker" fallback={FALLBACK} revisions={store} userGrants={noGrants} prism={['fr']} />);
    expect(host.querySelector('[data-sticker-ref="pack"]')).not.toBeNull();
    await act(async () => {
      root?.render(<StickerRefView reference={{ kind: 'pack', pack: 'autre-pack', rev: 1, key: 'x', alt: '🙂' }} side={160} alt="Sticker" fallback={FALLBACK} revisions={store} userGrants={noGrants} prism={['fr']} />);
    });
    expect(host.querySelector('[data-test-fallback]')).toBeNull();
    expect(host.querySelector('[data-sticker-ref-pending]')).not.toBeNull();
  });
});
