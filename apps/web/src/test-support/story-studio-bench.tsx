import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, beforeEach } from 'bun:test';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';
import * as uploadsEndpoints from '@meeshy/shared/api/endpoints/uploads';

import { createHttpTransport } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { PublicationKind } from '@/lib/stories/publication-kind';
import { createStudioDraftStore, type StudioDraftSnapshot, type StudioPageSnapshot, type StudioDraftStore } from '@/lib/stories/studio-draft-store';
import { memoryDeviceRecords } from '@/lib/send/send-queue';
import { createStudioOutbox, type StudioOutbox } from '@/lib/stories/studio-outbox';
import StoryComposeScreen, { type StoryStudioDeps } from '@/routes/story-compose';
import type { StudioEdit } from '@/routes/use-studio-edit';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from './happy-dom-environment';

/**
 * LE BANC DU STUDIO (#6900), partagé par ses témoins d'écran — extrait par la
 * revue-correction de #7684 quand `story-compose.test.tsx` passait les mille
 * lignes : les PAGES ont leur propre fichier (`story-compose-pages.test.tsx`),
 * et un banc recopié deux fois divergerait au premier ajustement.
 *
 * Tout le réseau passe par `StoryStudioDeps` INJECTÉ (transport JSON, client
 * TUS, magasin de brouillons) — aucun `globalThis.fetch` rebranché.
 * `registerStudioBench()` pose les crochets du fichier qui l'appelle.
 */
export const VIEWER_ID = 'c'.repeat(24);
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];

export function registerStudioBench(): void {
  beforeAll(async () => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    // L'allemand sert le témoin de RANG D-113 (§ 4.4, « en ALLEMAND ») : en
    // français, un libellé en dur et un libellé du catalogue rendent le même
    // texte — leçon 261.
    await Promise.all([loadInterfaceCatalog('fr'), loadInterfaceCatalog('de')]);
    // Un budget de tours ne peut pas attendre un `import()` : les chunks à la
    // demande de l'écran (moteur, montée, feuille d'audience, éditeur d'objet)
    // sont réchauffés avant tout montage.
    await Promise.all([
      import('@/components/scene-player'),
      import('@/lib/api/post-media-upload'),
      import('@/routes/story-compose-audience-sheet'),
      import('@/routes/story-compose-editor'),
      import('@/routes/story-compose-pages'),
      import('@/routes/story-compose-frame'),
      import('@/routes/story-compose-object-menu'),
      import('@/routes/story-compose-effects'),
      import('@/routes/story-compose-overlays'),
      import('@/lib/stories/studio-composite'),
      import('@/components/layout-mark'),
    ]);
  });

  afterAll(async () => {
    // Une tâche du planificateur de React encore en file (un rendu suspendu
    // résolu après le dernier démontage) s'exécuterait APRÈS le retrait de la
    // fenêtre : `window.event` lève entre deux fichiers. On la laisse passer
    // tant que la fenêtre existe.
    await flush();
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    document.documentElement.lang = 'fr';
    await releaseHappyDomIfRegistered();
  });

  beforeEach(() => {
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    act(() => {
      sessionStore.getState().establish({
        user: { id: VIEWER_ID, username: 'auteur', displayName: 'Auteur', avatar: '' },
        token: 'jeton-du-temoin',
        sessionToken: 'session-du-temoin',
        expiresIn: 3600,
      });
    });
  });

  afterEach(() => {
    act(() => {
      mounted.splice(0).forEach(({ root, container }) => {
        root.unmount();
        container.remove();
      });
      sessionStore.getState().clearSession();
    });
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
  });
}

export async function flush(condition?: () => boolean): Promise<void> {
  const limit = Date.now() + 2000;
  for (;;) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      for (let i = 0; i < 5; i += 1) await Promise.resolve();
    });
    if (condition === undefined || condition() || Date.now() >= limit) return;
  }
}

export function mount(deps: StoryStudioDeps, initialKind?: PublicationKind): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  act(() => {
    root.render(<QueryClientProvider client={appQueryClient}>{initialKind === undefined ? <StoryComposeScreen deps={deps} /> : <StoryComposeScreen deps={deps} initialKind={initialKind} />}</QueryClientProvider>);
  });
  return container;
}

/** LE STUDIO ROUVERT SUR UNE PUBLICATION (#9317) — le même banc, monté en
 * édition : la route (`publication-edit.tsx`) n'y ajoute que l'hydratation. */
export function mountEdit(deps: StoryStudioDeps, edit: StudioEdit): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  act(() => {
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <StoryComposeScreen deps={deps} initialKind={edit.origin.kind} edit={edit} />
      </QueryClientProvider>,
    );
  });
  return container;
}

export function unmountAll(): void {
  act(() => {
    mounted.splice(0).forEach(({ root, container }) => {
      root.unmount();
      container.remove();
    });
  });
}

/**
 * CHOISIR UN FICHIER PAR LE CHEMIN DE L'AUTEUR — le son par sa porte ; un
 * média par la porte « Ajouter » et la tuile Photos de son panneau (#23033),
 * sauf en retouche, qui garde sa porte du fond.
 */
export function selectFile(host: ParentNode, door: 'visual' | 'sound', file: File): void {
  pickFiles(door === 'visual' ? photoInput(host) : host.querySelector<HTMLInputElement>('input[data-door="sound"]')!, [file]);
}

export const addDoor = (host: ParentNode): HTMLButtonElement | null => host.querySelector<HTMLButtonElement>('[data-story-option="add"]');

/** Ouvre le panneau « Ajouter » s'il est fermé, et rend l'entrée de sa tuile `source`. */
export function addPanelInput(host: ParentNode, source: 'photo' | 'file'): HTMLInputElement {
  const door = addDoor(host);
  if (door !== null && door.getAttribute('aria-pressed') !== 'true') act(() => door.click());
  return host.querySelector<HTMLInputElement>(`[data-story-studio-add] [data-composer-source="${source}"] input`)!;
}

function photoInput(host: ParentNode): HTMLInputElement {
  return host.querySelector<HTMLInputElement>('input[data-door="visual"]') ?? addPanelInput(host, 'photo');
}

export function pickFiles(input: HTMLInputElement, files: readonly File[]): void {
  const transfer = new DataTransfer();
  files.forEach((file) => transfer.items.add(file));
  act(() => {
    Object.defineProperty(input, 'files', { value: transfer.files, configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function writeNativeValue(element: HTMLElement, prototype: object | null, value: string): boolean {
  if (prototype === null) return false;
  const setter: unknown = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  if (typeof setter !== 'function') return writeNativeValue(element, Object.getPrototypeOf(prototype), value);
  Reflect.apply(setter, element, [value]);
  return true;
}

/** Le point où le doigt touche l'invite : `happy-dom` ne peint rien, la
 * boîte de la saisie y est POSÉE (hors de toute boîte peinte substituée par un
 * témoin, `tapObject` en pose en 10,10 → 110,50). */
const INVITE_BOX = { top: 100, left: 20, width: 200, height: 40 } as const;
const INVITE_POINT = { clientX: 120, clientY: 120 } as const;

/** TOUCHER LA SCÈNE — par le calque des gestes, comme le doigt (#8515) :
 * c'est lui qui recouvre la scène, jamais la saisie. */
export function tapStageAt(host: ParentNode, point: { readonly clientX: number; readonly clientY: number }): void {
  const layer = host.querySelector<HTMLElement>('[data-story-stage-gestures]');
  if (layer === null) throw new Error('aucun calque des gestes : la scène ne se touche pas');
  layer.setPointerCapture = () => undefined;
  const at = { bubbles: true, button: 0, pointerId: 1, ...point };
  act(() => layer.dispatchEvent(new PointerEvent('pointerdown', at)));
  act(() => layer.dispatchEvent(new PointerEvent('pointerup', at)));
}

/** TOUCHER L'INVITE « Écrivez… » — la boîte de la saisie. */
export function tapInvite(host: ParentNode): void {
  const field = host.querySelector<HTMLTextAreaElement>('#story-studio-text');
  if (field === null) throw new Error('aucune invite à écrire sur la scène');
  field.getBoundingClientRect = () => fakeRect(INVITE_BOX);
  tapStageAt(host, INVITE_POINT);
}

/**
 * **ÉCRIRE COMME UN AUTEUR** (#8515) — la saisie n'est remplie qu'une fois
 * ATTEINTE par le doigt : un toucher sur l'invite (un texte vide), deux sur un
 * texte déjà écrit (la sélection silencieuse le sélectionne au premier). Le
 * banc écrivait directement dans le champ et gardait le défaut : le calque des
 * gestes le couvrait et aucun doigt n'y arrivait.
 */
export function typeText(host: ParentNode, value: string): void {
  const reached = () => document.activeElement !== null && document.activeElement === host.querySelector('#story-studio-text');
  if (!reached()) tapInvite(host);
  if (!reached()) tapInvite(host);
  if (!reached()) throw new Error('toucher la scène n’a pas donné le focus à la saisie : on ne peut pas y écrire (#8515)');
  const textarea = host.querySelector<HTMLTextAreaElement>('#story-studio-text')!;
  act(() => {
    if (!writeNativeValue(textarea, Object.getPrototypeOf(textarea), value)) throw new Error('aucun setter natif de value');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Un `DOMRect` complet — `happy-dom` ne peint rien (toutes ses boîtes sont
 * `0,0,0,0`) : c'est en le SUBSTITUANT sur les deux nœuds réels (la carte,
 * le texte peint) qu'on peut prouver, hors navigateur, que la saisie ADOPTE
 * la boîte MESURÉE plutôt qu'une formule recopiée (défaut 1, revue-correction). */
export function fakeRect(box: { readonly top: number; readonly left: number; readonly width: number; readonly height: number }): DOMRect {
  const { top, left, width, height } = box;
  return { top, left, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect;
}

/** Ce qui est OFFERT : un calque qui sort reste monté le temps de son fondu, inerte (#18335). */
export const offered = <E extends Element = HTMLElement>(host: ParentNode, selector: string): readonly E[] =>
  [...host.querySelectorAll<E>(selector)].filter((element) => element.closest('[data-leaving], [data-row-exiting]') === null);
export const publishButton = (host: ParentNode): HTMLButtonElement | null => offered<HTMLButtonElement>(host, '[data-story-publish]')[0] ?? null;
export const removeButton = (host: ParentNode, label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

export type Harness = {
  readonly deps: StoryStudioDeps;
  readonly posts: Array<Record<string, unknown>>;
  /** Les `PUT /posts/:id` d'un enregistrement (#9317) — le chemin et le corps. */
  readonly puts: Array<{ readonly path: string; readonly body: Record<string, unknown> }>;
  readonly uploadCreations: () => number;
  /** Les montées ABANDONNÉES en vol — le signal de l'appelant a coupé le
   * transport (`uploadsHold`). */
  readonly uploadAborts: () => number;
  /** Rend la PLUS ANCIENNE réponse `POST /posts` retenue (`postsHold`) — les
   * témoins d'une séquence (#7707) avancent ainsi requête par requête. */
  readonly releasePost: () => void;
  /** Les `POST /posts` retenus que le signal de l'appelant a COUPÉS en vol (#10316). */
  readonly postAborts: () => number;
  /** L'en-tête `X-Client-Mutation-Id` de chaque `POST /posts`, dans l'ordre (#10316). */
  readonly postMutationIds: Array<string | null>;
};

/** Un seul banc : `POST /posts` répond `postsStatus`, la montée TUS rend
 * `pm-<n>` (ou lève tant que `uploadsFail()` est vrai). */
export function harness(options: {
  readonly postsStatus?: () => number;
  /** Un REFUS composé pour un `POST /posts` (#13422) — `null` ⇒ `postsStatus`
   * décide. Reçoit le corps envoyé et son rang (0 pour le premier). */
  readonly postsRefusal?: (posted: Record<string, unknown>, index: number) => { readonly status: number; readonly body: Record<string, unknown> } | null;
  readonly uploadsFail?: () => boolean;
  /** Tant que vrai, le transfert d'octets RESTE en vol jusqu'à son abandon. */
  readonly uploadsHold?: () => boolean;
  /** Tant que vrai, chaque `POST /posts` RESTE en vol jusqu'à `releasePost()`
   * — la requête est ENREGISTRÉE (`posts`) dès son émission. */
  readonly postsHold?: () => boolean;
  readonly drafts?: StudioDraftStore;
  /** Les publications non envoyées de l'appareil (#13416) — une par banc, sauf
   * à rejouer un rechargement en passant la même. */
  readonly outbox?: StudioOutbox;
  /** Le statut des `PUT /posts/:id` (#9317) — 200 par défaut. */
  readonly putsStatus?: () => number;
}): Harness {
  const posts: Array<Record<string, unknown>> = [];
  const puts: Array<{ readonly path: string; readonly body: Record<string, unknown> }> = [];
  const heldPosts: Array<() => void> = [];
  const postMutationIds: Array<string | null> = [];
  let postAborts = 0;
  let creations = 0;
  let aborts = 0;
  const postsFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (init?.method === 'PUT' && url.includes(`${postsEndpoints.root}/`)) {
      const path = url.slice(url.indexOf(postsEndpoints.root));
      puts.push({ path, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      const status = options.putsStatus?.() ?? 200;
      const id = decodeURIComponent(path.slice(postsEndpoints.root.length + 1));
      const body = status === 200 ? { success: true, data: { id, type: 'POST', createdAt: '2026-10-01T10:00:00.000Z' } } : { success: false, error: 'refus', code: 'INVALID_POST_UPDATE' };
      return new Response(JSON.stringify(body), { status });
    }
    if (!url.endsWith(postsEndpoints.root) || init?.method !== 'POST') throw new Error(`appel inattendu : ${init?.method} ${url}`);
    posts.push(JSON.parse(String(init.body)) as Record<string, unknown>);
    postMutationIds.push(new Headers(init.headers).get('X-Client-Mutation-Id'));
    if (options.postsHold?.() === true) {
      await new Promise<void>((resolve, reject) => {
        heldPosts.push(resolve);
        init.signal?.addEventListener('abort', () => {
          postAborts += 1;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    }
    const refusal = options.postsRefusal?.(posts[posts.length - 1]!, posts.length - 1) ?? null;
    if (refusal !== null) return new Response(JSON.stringify(refusal.body), { status: refusal.status });
    const status = options.postsStatus?.() ?? 201;
    const body = status === 201 ? { success: true, data: { id: `post-${posts.length}` } } : { success: false, error: 'boom' };
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  const uploadsFetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (options.uploadsFail?.() === true) throw new TypeError('Failed to fetch');
    if (init?.method === 'POST') {
      creations += 1;
      return new Response(null, { status: 201, headers: { Location: uploadsEndpoints.byWildcard(`up-${creations}`) } });
    }
    if (options.uploadsHold?.() === true) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          aborts += 1;
          reject(new DOMException('Aborted', 'AbortError'));
        });
      });
    }
    return new Response(
      JSON.stringify({ success: true, data: { attachment: { id: `pm-${creations}`, fileUrl: `2026/09/u/f-${creations}.jpg`, mimeType: 'image/jpeg' } } }),
      { status: 200, headers: { 'Upload-Offset': '3' } },
    );
  }) as typeof fetch;
  return {
    posts,
    puts,
    uploadCreations: () => creations,
    uploadAborts: () => aborts,
    releasePost: () => heldPosts.shift()?.(),
    postAborts: () => postAborts,
    postMutationIds,
    deps: {
      api: { source: 'gateway', transport: createHttpTransport({ base: '', fetchImpl: postsFetch }) },
      upload: { source: 'gateway', base: 'https://gate.test', credential: () => ({ kind: 'registered', token: 't' }), fetchImpl: uploadsFetch },
      drafts: options.drafts ?? createStudioDraftStore(null),
      outbox: options.outbox ?? createStudioOutbox(memoryDeviceRecords()),
      // Les miniatures d'effet liraient le fond par le RÉSEAU réel (#9828) : le
      // banc rend aussitôt « pas de rendu réduit », la tuile peint le fond lui-même.
      thumbnails: async () => null,
    },
  };
}

export const image = () => new File([new Uint8Array([1, 2, 3])], 'fond.jpg', { type: 'image/jpeg' });

/** UN brouillon SEMÉ à UNE page (schéma 2, #7684) — la forme que les témoins
 * de ce fichier écrivent DIRECTEMENT dans le magasin, sans passer par
 * l'écran. `visibility` reste au niveau du BROUILLON (pas de la page) ; tout
 * le reste (`texts`, `background`, `overlay`, `sound`) va sur `page-1`. */
export function onePageSnapshot(fields: {
  readonly texts: StudioPageSnapshot['texts'];
  readonly visibility?: StudioDraftSnapshot['visibility'];
  readonly background?: StudioPageSnapshot['background'];
  readonly overlay?: StudioPageSnapshot['overlay'];
  readonly sound?: StudioPageSnapshot['sound'];
}): StudioDraftSnapshot {
  const { texts, visibility, background, overlay, sound } = fields;
  return {
    schema: 2,
    pages: [
      {
        id: 'page-1',
        texts,
        ...(background !== undefined ? { background } : {}),
        ...(overlay !== undefined ? { overlay } : {}),
        ...(sound !== undefined ? { sound } : {}),
      },
    ],
    currentPage: 'page-1',
    ...(visibility !== undefined ? { visibility } : {}),
  };
}

