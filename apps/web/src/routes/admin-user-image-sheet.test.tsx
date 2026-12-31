import { QueryClientProvider } from '@tanstack/react-query';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { MEMBER_EXTRAS } from '@/lib/admin/member-fixture';
import type { AdminUserDetail } from '@/lib/api/admin-user-detail';
import type { HttpRequest } from '@/lib/api/http';
import { appQueryClient } from '@/lib/api/query-client';
import { loadAdminInterfaceCatalog, translateAdmin } from '@/lib/i18n-admin-catalog';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { pathOf, routedTransport } from '@/test-support/routed-transport';

import { AdminUserImageSheet } from './admin-user-image-sheet';
import { leaveReadsOffline } from '@/test-support/real-gateway-guard';

leaveReadsOffline('/me/permissions');

/**
 * **POSER LA PHOTO OU LA BANNIÈRE D'UN MEMBRE** (#8217) — ce que
 * l'administrateur voit et ce qui part : les images PUBLIQUES du membre sont
 * proposées (la passerelle les choisit), en choisir une pose SA référence,
 * retirer pose `none`, et le membre renvoyé remonte à la fiche.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadAdminInterfaceCatalog('fr');
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => {
  mounter.unmountAll();
  appQueryClient.clear();
});

const membre = (surcharge: Partial<AdminUserDetail> = {}): AdminUserDetail => ({
  id: 'u-alice',
  username: 'alice',
  displayName: 'Alice',
  firstName: '',
  lastName: '',
  bio: '',
  avatar: '',
  banner: '',
  profileCompletionRate: null,
  email: 'alice@example.test',
  phoneNumber: '',
  role: 'USER',
  timezone: '',
  systemLanguage: 'fr',
  regionalLanguage: '',
  customDestinationLanguage: '',
  isActive: true,
  isOnline: false,
  deactivatedAt: null,
  deletedAt: null,
  deletedBy: null,
  lockedUntil: null,
  lockedReason: null,
  failedLoginAttempts: 0,
  lastPasswordChange: null,
  twoFactorEnabledAt: null,
  twoFactorEnabled: false,
  emailVerifiedAt: null,
  phoneVerifiedAt: null,
  lastActiveAt: null,
  createdAt: null,
  updatedAt: null,
  ...MEMBER_EXTRAS,
  ...surcharge,
});

const CANDIDATES = [
  { id: 'm-1', fileUrl: '/p/1.jpg', thumbnailUrl: '/p/1-t.jpg' },
  { id: 'm-2', fileUrl: '/p/2.jpg', thumbnailUrl: null },
];

async function monter(
  options: { readonly actuel?: Partial<AdminUserDetail>; readonly candidates?: readonly unknown[]; readonly refus?: boolean; readonly lecturesEnPanne?: number; readonly enLigne?: () => boolean; readonly panne?: { now: boolean }; readonly retenue?: boolean } = {},
) {
  let pannes = options.lecturesEnPanne ?? 0;
  const t = routedTransport((req: HttpRequest) => {
    if (req.method === 'GET' && pathOf(req) === '/api/v1/admin/users/u-alice/profile-image-candidates') {
      if (pannes > 0 || options.panne?.now === true) {
        pannes = Math.max(0, pannes - 1);
        return { ok: false, status: 500, error: 'Internal server error' };
      }
      const lignes = options.candidates ?? CANDIDATES;
      return { ok: true, data: lignes, pagination: { total: lignes.length, offset: 0, limit: 30, hasMore: false } };
    }
    if (req.method === 'PUT' && pathOf(req).startsWith('/api/v1/admin/users/u-alice/profile-images/')) {
      if (options.retenue === true) return new Promise(() => undefined);
      if (options.refus) return { ok: false, status: 400, error: 'refus', code: 'PROFILE_IMAGE_NOT_ELIGIBLE' };
      const corps = req.body as { source: string; mediaId?: string };
      const url = corps.source === 'media' ? CANDIDATES.find((c) => c.id === corps.mediaId)?.fileUrl ?? '' : '';
      return { ok: true, data: { ...membre(options.actuel), avatar: url } };
    }
    return undefined;
  });
  const annonces: string[] = [];
  const poses: AdminUserDetail[] = [];
  let fermetures = 0;
  const host = await mounter.mount(
    <QueryClientProvider client={appQueryClient}>
      <AdminUserImageSheet
        membre={membre(options.actuel)}
        kind="avatar"
        language="fr"
        deps={{ source: 'gateway', transport: t.transport }}
        isOnline={options.enLigne ?? (() => true)}
        onAnnounce={(texte) => annonces.push(texte)}
        onSaved={(aJour) => poses.push(aJour)}
        onClose={() => {
          fermetures += 1;
        }}
      />
    </QueryClientProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  return { host, calls: t.calls, annonces, poses, fermetures: () => fermetures };
}

describe('choisir parmi les images publiques du membre', () => {
  test('propose les candidates servies, vignette d’abord', async () => {
    const { host } = await monter();

    const boutons = [...host.querySelectorAll<HTMLButtonElement>('[data-admin-image-candidate]')];
    expect(boutons.map((b) => b.dataset.adminImageCandidate)).toEqual(['m-1', 'm-2']);
    expect(boutons[0]?.getAttribute('aria-label')).toBe('Utiliser l’image 1 sur 2');
  });

  test('en choisir une pose SA référence, remonte le membre et ferme la feuille', async () => {
    const { host, calls, poses, annonces, fermetures } = await monter();

    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-candidate="m-2"]'));

    const pose = calls().find((req) => req.method === 'PUT');
    expect(pathOf(pose!)).toBe('/api/v1/admin/users/u-alice/profile-images/avatar');
    expect(pose?.body).toEqual({ source: 'media', mediaId: 'm-2' });
    expect(poses.map((m) => m.avatar)).toEqual(['/p/2.jpg']);
    expect(annonces).toContain('Image mise à jour');
    expect(fermetures()).toBe(1);
  });

  test('sans image publique, le dit — et le téléversement reste offert', async () => {
    const { host } = await monter({ candidates: [] });

    expect(host.querySelector('[data-admin-image-candidates-empty]')?.textContent).toBe('Aucune image publique à proposer.');
    expect(host.querySelector('[data-admin-image-upload]')).not.toBeNull();
  });

  test('des candidates illisibles se disent avec un « Réessayer » qui les relit (#9463)', async () => {
    const { host, calls } = await monter({ lecturesEnPanne: 1 });
    const lectures = () => calls().filter((req) => req.method === 'GET').length;

    expect(host.querySelector('[data-admin-error]')?.textContent).toContain('Ses images publiques n’ont pas pu être chargées.');
    expect(host.querySelector('[data-admin-image-candidate]')).toBeNull();
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-retry]'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(lectures()).toBe(2);
    expect(host.querySelectorAll('[data-admin-image-candidate]')).toHaveLength(2);
  });

  test('une relecture en échec garde les candidates DÉJÀ servies — le cache d’abord (#9463)', async () => {
    const panne = { now: false };
    const { host } = await monter({ panne });
    expect(host.querySelectorAll('[data-admin-image-candidate]')).toHaveLength(2);

    panne.now = true;
    await act(async () => {
      await appQueryClient.refetchQueries();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(host.querySelectorAll('[data-admin-image-candidate]')).toHaveLength(2);
    expect(host.querySelector('[data-admin-error]')).toBeNull();
  });

  test('hors ligne, choisir une candidate n’écrit rien et dit pourquoi (#9463)', async () => {
    const { host, calls, poses } = await monter({ enLigne: () => false });

    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-candidate="m-1"]'));

    expect(calls().filter((req) => req.method === 'PUT')).toEqual([]);
    expect(host.querySelector('[data-admin-image-refused]')?.getAttribute('data-admin-image-refused')).toBe('offline');
    expect(poses).toEqual([]);
  });

  test('un refus de la passerelle se dit, et la feuille reste ouverte', async () => {
    const { host, fermetures, poses } = await monter({ refus: true });

    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-candidate="m-1"]'));

    expect(host.querySelector('[data-admin-image-refused]')?.textContent).toBe('Échec de la mise à jour de l’image');
    expect(poses).toEqual([]);
    expect(fermetures()).toBe(0);
  });
});

describe('ce que la grille dit d’elle-même (#25402)', () => {
  test('l’image posée est pressée et cochée ; les autres non', async () => {
    const { host } = await monter({ actuel: { avatar: '/p/1.jpg' } });
    const un = host.querySelector('[data-admin-image-candidate="m-1"]');
    const deux = host.querySelector('[data-admin-image-candidate="m-2"]');
    expect(un?.getAttribute('aria-pressed')).toBe('true');
    expect(un?.querySelector('[data-admin-image-chosen]')).not.toBeNull();
    expect(deux?.getAttribute('aria-pressed')).toBe('false');
    expect(deux?.querySelector('[data-admin-image-chosen]')).toBeNull();
  });

  test('la vignette en vol tourne l’anneau du kit et se dit occupée', async () => {
    const { host } = await monter({ retenue: true });
    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-candidate="m-2"]'));
    const deux = host.querySelector('[data-admin-image-candidate="m-2"]');
    expect(deux?.getAttribute('aria-busy')).toBe('true');
    expect(deux?.querySelector('[data-kit-progress-ring]')).not.toBeNull();
    expect(host.querySelector('[data-admin-image-candidate="m-1"]')?.hasAttribute('aria-busy')).toBe(false);
  });
});

describe('retirer l’image', () => {
  test('n’est offert que quand une image est posée, et pose `none`', async () => {
    const sans = await monter();
    expect(sans.host.querySelector('[data-admin-image-remove]')).toBeNull();
    mounter.unmountAll();

    const avec = await monter({ actuel: { avatar: '/actuel.jpg' } });
    await mounter.click(avec.host.querySelector<HTMLButtonElement>('[data-admin-image-remove]'));
    expect(document.querySelector('[data-admin-confirm]')?.textContent).toContain(translateAdmin('fr', 'admin.images.removeConfirm'));
    expect(avec.calls().filter((req) => req.method === 'PUT')).toEqual([]);
    await mounter.click(document.querySelector<HTMLButtonElement>('[data-admin-confirm] [data-admin-action="confirm"]'));

    expect(avec.calls().find((req) => req.method === 'PUT')?.body).toEqual({ source: 'none' });
    expect(avec.annonces).toContain('Image retirée');
  });

  test('hors ligne, retirer n’écrit rien et dit pourquoi (#9463)', async () => {
    const { host, calls } = await monter({ actuel: { avatar: '/actuel.jpg' }, enLigne: () => false });

    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-remove]'));
    await mounter.click(document.querySelector<HTMLButtonElement>('[data-admin-confirm] [data-admin-action="confirm"]'));

    expect(calls().filter((req) => req.method === 'PUT')).toEqual([]);
    expect(host.querySelector('[data-admin-image-refused]')?.getAttribute('data-admin-image-refused')).toBe('offline');
  });
});

describe('l’aperçu immédiat et le refus de RANG (#8289)', () => {
  async function monterAvecApercu(reponse: 'ok' | 'rang') {
    const t = routedTransport((req: HttpRequest) => {
      if (req.method === 'GET' && pathOf(req) === '/api/v1/admin/users/u-alice/profile-image-candidates') {
        return { ok: true, data: CANDIDATES, pagination: { total: CANDIDATES.length, offset: 0, limit: 30, hasMore: false } };
      }
      if (req.method === 'PUT') {
        return reponse === 'rang' ? { ok: false, status: 403, error: 'Hiérarchie insuffisante' } : { ok: true, data: { ...membre(), avatar: '/p/1.jpg' } };
      }
      return undefined;
    });
    const apercus: (string | null)[] = [];
    const echecs: string[] = [];
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminUserImageSheet
          membre={membre()}
          kind="avatar"
          language="fr"
          deps={{ source: 'gateway', transport: t.transport }}
          isOnline={() => true}
          onAnnounce={() => {}}
          onSaved={() => {}}
          onPreview={(_kind, url) => apercus.push(url)}
          onFailed={(_kind, message) => echecs.push(message)}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    return { host, apercus, echecs };
  }

  test('choisir une image la montre AVANT la réponse de la passerelle', async () => {
    const { host, apercus } = await monterAvecApercu('ok');

    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-candidate="m-1"]'));

    expect(apercus).toEqual(['/p/1.jpg']);
  });

  test('un 403 dit le RANG, jamais « échec » — et l’aperçu est retiré', async () => {
    const { host, echecs } = await monterAvecApercu('rang');

    await mounter.click(host.querySelector<HTMLButtonElement>('[data-admin-image-candidate="m-1"]'));

    const motif = 'Refusé : votre rôle ne permet pas de modifier ce membre';
    expect(host.querySelector('[data-admin-image-refused]')?.textContent).toBe(motif);
    expect(echecs).toEqual([motif]);
  });

  test('la feuille est CENTRÉE, jamais plein écran', async () => {
    const { host } = await monterAvecApercu('ok');
    expect(host.querySelector('dialog')?.dataset.sheetPresentation).toBe('centered');
  });
});


describe('une photo HEIC que la passerelle écarte (#12322)', () => {
  async function televerserHeic(reponseUpload: { readonly ok: boolean; readonly status?: number }) {
    const t = routedTransport((req: HttpRequest) => {
      if (req.method === 'GET' && pathOf(req) === '/api/v1/admin/users/u-alice/profile-image-candidates') {
        return { ok: true, data: [], pagination: { total: 0, offset: 0, limit: 30, hasMore: false } };
      }
      if (req.method === 'POST' && pathOf(req) === '/api/v1/attachments/upload') {
        return reponseUpload.ok
          ? { ok: true, data: { attachments: [] } }
          : { ok: false, status: reponseUpload.status ?? 415, error: 'Unsupported media type' };
      }
      return undefined;
    });
    const echecs: string[] = [];
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminUserImageSheet
          membre={membre()}
          kind="avatar"
          language="fr"
          deps={{ source: 'gateway', transport: t.transport }}
          isOnline={() => true}
          onAnnounce={() => {}}
          onSaved={() => {}}
          onFailed={(_kind, message) => echecs.push(message)}
          onClose={() => {}}
        />
      </QueryClientProvider>,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const input = host.querySelector<HTMLInputElement>('[data-admin-image-file]')!;
    const heic = new File([new Uint8Array(16)], 'IMG_0042.HEIC', { type: '' });
    Object.defineProperty(input, 'files', { configurable: true, value: [heic] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return { host, calls: t.calls, echecs };
  }

  const MOTIF = 'Ce format de photo (HEIC) n’est pas encore accepté. Choisissez une photo JPEG ou PNG.';

  test('écartée sans adresse servie, la feuille dit la cause FORMAT, jamais « échec »', async () => {
    const { host, calls, echecs } = await televerserHeic({ ok: true });

    expect(calls().some((req) => req.method === 'POST' && pathOf(req) === '/api/v1/attachments/upload')).toBe(true);
    expect(host.querySelector('[data-admin-image-refused]')?.getAttribute('data-admin-image-refused')).toBe('format');
    expect(host.querySelector('[data-admin-image-refused]')?.textContent).toBe(MOTIF);
    expect(echecs).toEqual([MOTIF]);
  });

  test('refusée par un 415, la cause dite est la même', async () => {
    const { host } = await televerserHeic({ ok: false, status: 415 });

    expect(host.querySelector('[data-admin-image-refused]')?.getAttribute('data-admin-image-refused')).toBe('format');
  });
});

describe('#26812 — le fichier choisi se voit dans la feuille pendant qu’il monte', () => {
  async function televerser(file: File) {
    const envois: HttpRequest[] = [];
    const apercus: (string | null)[] = [];
    const t = routedTransport((req: HttpRequest) => {
      if (pathOf(req) !== '/api/v1/attachments/upload') return { ok: true, data: [], pagination: { total: 0, offset: 0, limit: 30, hasMore: false } };
      envois.push(req);
      return new Promise(() => undefined);
    });
    const host = await mounter.mount(
      <QueryClientProvider client={appQueryClient}>
        <AdminUserImageSheet
          membre={membre({ avatar: '/p/avant.jpg' })}
          kind="avatar"
          language="fr"
          deps={{ source: 'gateway', transport: t.transport }}
          recompress={async (blob) => blob}
          isOnline={() => true}
          onAnnounce={() => undefined}
          onSaved={() => undefined}
          onPreview={(_kind, url) => apercus.push(url)}
          onClose={() => undefined}
        />
      </QueryClientProvider>,
    );
    const input = host.querySelector<HTMLInputElement>('[data-admin-image-file]');
    if (input === null) throw new Error('sélecteur absent');
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const figure = () => host.querySelector('[data-admin-image-current]');
    return {
      envois,
      apercus,
      image: () => figure()?.querySelector('img')?.getAttribute('src') ?? '',
      cercle: () => figure()?.querySelector('[data-kit-progress-ring]')?.getAttribute('data-form'),
    };
  }

  test('l’image choisie prend la place de l’ancienne, sous un cercle qui suit la part montée', async () => {
    const { envois, apercus, image, cercle } = await televerser(new File(['jpeg'], 'plage.jpg', { type: 'image/jpeg' }));
    expect(image()).toMatch(/^blob:/);
    expect(apercus).toEqual([image()]);
    expect(cercle()).toBe('indeterminate');
    await act(async () => envois[0]?.onUploadProgress?.(1, 2));
    expect(cercle()).toBe('determinate');
  });

  test('un HEIC que ce navigateur ne lit pas garde l’ancienne image, jamais une image cassée', async () => {
    const { apercus, image, cercle } = await televerser(new File([new Uint8Array(16)], 'IMG_0042.HEIC', { type: '' }));
    expect(image()).toContain('avant.jpg');
    expect(apercus).toEqual([]);
    expect(cercle()).toBe('indeterminate');
  });
});
