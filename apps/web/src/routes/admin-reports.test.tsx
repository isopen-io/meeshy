import * as adminEndpoints from '@meeshy/shared/api/endpoints/admin';
import { describe, expect, test } from 'bun:test';

import { AdminSectionScreen } from '@/components/admin/section-screen';
import { OBJECT_ID, servedMessageEntity, servedPerson, servedReport, servedStats } from '@/lib/admin/report-fixtures';
import type { AdminDeps } from '@/lib/api/admin';
import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import { createRouter, navigate } from '@/lib/router';
import { typeInto } from '@/test-support/act-mount';
import { adminIdentityFixture, expectNoRawIdentifiers } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';
import { resultatServi } from '@/test-support/served-pagination';

import { AdminReportsPanel } from './admin-reports';
import { interpretReportStatus } from '@/lib/admin/interpret/enums';
import { translateAdmin } from '@/lib/i18n-admin-catalog';

/**
 * **LA LISTE DES SIGNALEMENTS** (#8876, #6726) — nommée, filtrée dans l'adresse,
 * triée, paginée ; chaque rangée ouvre sa fiche ; le bandeau de la file pose les
 * filtres ; les états (squelette, vide, vide filtré, erreur, refus) sont dessinés.
 */

const { mount, mounter } = setupAdminKitTests();
const BIGBOSS = adminIdentityFixture({ role: 'BIGBOSS' });
const NOW = new Date('2026-09-30T12:00:00.000Z');

type Handler = (path: string) => ApiResult<unknown> | Promise<ApiResult<unknown>>;

function scripted(handlers: { readonly list: Handler; readonly stats?: Handler }): { readonly deps: AdminDeps; readonly paths: string[] } {
  const paths: string[] = [];
  const transport = {
    request: async (request: HttpRequest) => {
      paths.push(request.path);
      if (request.path.startsWith(adminEndpoints.reportsStats)) return (handlers.stats ?? (() => resultatServi(servedStats())))(request.path);
      return handlers.list(request.path);
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway', transport }, paths };
}

const page = (reports: readonly unknown[], total = reports.length, hasMore = false) =>
  resultatServi({ data: { reports, pagination: { total, offset: 0, limit: 20, hasMore } } });

const ROWS = [
  servedReport(),
  servedReport({
    id: OBJECT_ID(11),
    reportedType: 'user',
    reportedEntityId: OBJECT_ID(20),
    reportType: 'spam',
    status: 'under_review',
    reporterId: null,
    reporter: null,
    reporterName: 'Visiteur',
    moderatorId: OBJECT_ID(9),
    moderator: servedPerson(9, { displayName: 'Léa Moreau', username: 'lea' }),
    reportedEntity: { type: 'user', id: OBJECT_ID(20), label: 'Awa Diop', owner: null, excerpt: null, isProtected: false, deleted: false, conversation: null },
  }),
  servedReport({
    id: OBJECT_ID(12),
    reportedType: 'post',
    reportedEntityId: OBJECT_ID(21),
    reportType: 'hate_speech',
    status: 'resolved',
    moderatorId: OBJECT_ID(9),
    moderator: servedPerson(9, { displayName: 'Léa Moreau', username: 'lea' }),
    actionTaken: 'content_removed',
    resolvedAt: '2026-09-30T08:00:00.000Z',
    reportedEntity: { type: 'post', id: OBJECT_ID(21), label: null, owner: servedPerson(7), excerpt: null, isProtected: true, deleted: false, conversation: null },
  }),
  servedReport({ id: OBJECT_ID(13), status: 'dismissed', reporterId: null, reporter: null, reportType: 'other' }),
  servedReport({
    id: OBJECT_ID(14),
    reportedEntity: servedMessageEntity({ excerpt: null, deleted: true }),
  }),
];

function Screen({ deps, lens }: { readonly deps: AdminDeps; readonly lens?: boolean }) {
  return (
    <AdminSectionScreen section="reports" language="fr" title="Signalements">
      {() => <AdminReportsPanel language="fr" deps={deps} now={() => NOW} {...(lens === true
            ? {
                lens: (announce: (message: string) => void) => (
                  <button type="button" data-lens-probe onClick={() => announce('Lens publiée')}>
                    lens
                  </button>
                ),
              }
            : {})} />}
    </AdminSectionScreen>
  );
}

async function open(deps: AdminDeps, url = '/admin/reports', identity = BIGBOSS, lens = false) {
  const { Router } = createRouter(
    { adminReports: { pattern: '/admin/reports', screen: async () => ({ default: () => <Screen deps={deps} lens={lens} /> }) } },
    () => <p>absent</p>,
  );
  navigate(url, true);
  const host = await mount(<Router wrap={(children) => children} skeleton={null} />, identity);
  for (let attempt = 0; attempt < 30 && host.querySelector('[data-admin-reports]') === null && host.textContent?.includes('Espace réservé') !== true; attempt += 1) {
    await mounter.settle();
  }
  await mounter.settle();
  return host;
}

const rowIds = (host: ParentNode) => [...host.querySelectorAll('[data-admin-row]')].map((row) => row.getAttribute('data-admin-row'));
const listPaths = (paths: readonly string[]) => paths.filter((path) => !path.startsWith(adminEndpoints.reportsStats));

describe('deux files, deux onglets dans l’adresse (#25402)', () => {
  test('sans la modération des lens, aucun onglet : la liste seule', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);
    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(rowIds(host).length).toBeGreaterThan(0);
  });

  test('avec elle, « Signalements » | « Lens » en tête ; l’onglet Lens remplace la liste et s’écrit dans l’adresse', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps, '/admin/reports', BIGBOSS, true);
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs.map((tab) => tab.textContent)).toEqual([translateAdmin('fr', 'admin.moderation.tab.reports'), translateAdmin('fr', 'admin.moderation.tab.lens')]);
    expect(host.querySelector('[data-lens-probe]')).toBeNull();

    await mounter.click(tabs[1] ?? null);
    await mounter.settle();
    expect(window.location.search).toContain('tab=lens');
    expect(host.querySelector('[data-lens-probe]')).not.toBeNull();
    expect(rowIds(host)).toEqual([]);
  });

  test('l’adresse ?tab=lens ouvre la file des lens', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps, '/admin/reports?tab=lens', BIGBOSS, true);
    expect(host.querySelector('[data-lens-probe]')).not.toBeNull();
  });

  test('sur l’onglet Lens, « Statistiques » des signalements quitte l’en-tête (#25402)', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps, '/admin/reports?tab=lens', BIGBOSS, true);
    expect(host.querySelector('[data-admin-reports-stats-open]')).toBeNull();
    mounter.unmountAll();
    const reports = await open(deps, '/admin/reports', BIGBOSS, true);
    expect(reports.querySelector('[data-admin-reports-stats-open]')).not.toBeNull();
  });

  test('un geste de la file des lens se dit dans la pastille de l’écran (#25402)', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps, '/admin/reports?tab=lens', BIGBOSS, true);
    await mounter.click(host.querySelector<HTMLElement>('[data-lens-probe]'));
    expect(host.querySelector('[data-admin-announcement]')?.textContent).toBe('Lens publiée');
  });
});

describe('la liste — nommée, jamais par identifiant', () => {
  test('chaque signalement dit qui est visé, pourquoi, où il en est, qui a signalé et qui le traite', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    expect(rowIds(host)).toEqual(ROWS.map((row) => row.id));
    const text = host.querySelector('table')?.textContent ?? '';
    for (const expected of [
      'Message de Membre 4',
      'Tu vas voir',
      'Awa Diop',
      'Publication de Membre 7',
      'Contenu protégé',
      'Harcèlement',
      'Indésirable',
      'Discours de haine',
      'Autre motif',
      'En attente',
      'En cours d’examen',
      'Résolu',
      'Classé sans suite',
      'Membre 3',
      'Visiteur',
      'Anonyme',
      'Léa Moreau',
      'Non assigné',
    ]) {
      expect(text).toContain(expected);
    }
    expectNoRawIdentifiers(host);
  });

  test('un message supprimé est barré et dit « supprimé »', async () => {
    const { deps } = scripted({ list: () => page([ROWS[4]]) });
    const host = await open(deps);

    const row = host.querySelector(`[data-admin-row="${OBJECT_ID(14)}"]`);
    expect(row?.textContent).toContain('supprimé');
    expect((row?.querySelector('[data-admin-entity]') as HTMLElement | null)?.textContent).toContain('Message de Membre 4');
  });

  test('chaque rangée ouvre SA fiche, dans l’espace courant', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    const links = [...host.querySelectorAll('[data-admin-row] td a')].filter((link) => link.getAttribute('href')?.startsWith('/admin/reports/'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual(ROWS.map((row) => `/admin/reports/${row.id}`));
  });

  test('« Résolu » ne date que les dossiers résolus ou rejetés ; le classé sans suite n’a pas de date de résolution', async () => {
    const { deps } = scripted({ list: () => page([ROWS[2], ROWS[3]]) });
    const host = await open(deps);

    const resolvedCell = (id: string) => host.querySelector(`[data-admin-row="${id}"] td:nth-child(7)`)?.textContent ?? '';
    expect(resolvedCell(OBJECT_ID(12))).not.toBe('—');
    expect(resolvedCell(OBJECT_ID(13))).toBe('—Non renseigné');
  });
});

describe('l’état de la file : des puces de statut au-dessus de la liste, les statistiques dans leur feuille', () => {
  const chip = (host: ParentNode, status: string) => host.querySelector<HTMLButtonElement>(`[data-admin-report-status-chip="${status}"]`);
  const openStats = async (host: ParentNode) => {
    await mounter.click(host.querySelector<HTMLElement>('[data-admin-page-header] [data-admin-reports-stats-open]'));
    return document.querySelector('[data-admin-detail="reports-stats"]');
  };

  test('« Tous » et les cinq statuts sont des puces comptées ; aucune carte ne redit le total cinq fois', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    const chips = [...host.querySelectorAll('[data-admin-report-status-chip]')].map((button) => button.getAttribute('data-admin-report-status-chip'));
    expect(chips).toEqual(['', 'pending', 'under_review', 'resolved', 'rejected', 'dismissed']);
    expect(chip(host, '')?.getAttribute('aria-pressed')).toBe('true');
    expect(chip(host, 'pending')?.textContent).toContain('12');
    expect(host.querySelector('[data-admin-stat]')).toBeNull();
    expect(host.textContent).not.toContain('sur 50 signalements');
    expect(host.querySelector('[data-admin-filter="status"]')).toBeNull();
  });

  test('un filtre secondaire ou la portée d’un élément retire les comptes globaux des puces (#25402)', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    for (const url of ['/admin/reports?reportType=spam', `/admin/reports?reportedEntityId=${OBJECT_ID(2)}`]) {
      const host = await open(deps, url);
      expect(chip(host, 'pending')?.textContent).not.toContain('12');
      expect(chip(host, 'pending')?.textContent).toBe(interpretReportStatus('pending', 'fr').label);
      mounter.unmountAll();
    }
    const byStatus = await open(deps, '/admin/reports?status=pending');
    expect(chip(byStatus, 'pending')?.textContent).toContain('12');
  });

  test('toucher « En attente » filtre la liste, relit la passerelle, et la puce dit qu’elle est posée', async () => {
    const { deps, paths } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    await mounter.click(chip(host, 'pending'));

    expect(window.location.search).toBe('?status=pending');
    expect(listPaths(paths).at(-1)).toContain('status=pending');
    expect(chip(host, 'pending')?.getAttribute('aria-pressed')).toBe('true');
    expect(chip(host, '')?.getAttribute('aria-pressed')).toBe('false');
  });

  test('le délai moyen est dit hors dossiers classés sans suite, dans la feuille « Statistiques »', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-stat="average"]')).toBeNull();
    const sheet = await openStats(host);
    const average = sheet?.querySelector('[data-admin-stat="average"]')?.textContent ?? '';
    expect(average).toContain('Délai moyen de résolution');
    expect(average).toMatch(/1\s+j\s+12\s+h/);
    expect(average).toContain('Hors dossiers classés sans suite');
  });

  test('sans dossier résolu ni rejeté, pas de durée inventée', async () => {
    const { deps } = scripted({
      list: () => page(ROWS),
      stats: () => resultatServi(servedStats({ resolvedReports: 0, rejectedReports: 0, averageResolutionTimeHours: 0 })),
    });
    const host = await open(deps);

    const average = (await openStats(host))?.querySelector('[data-admin-stat="average"]')?.textContent ?? '';
    expect(average).toContain('—');
    expect(average).toContain('Aucun dossier résolu ou rejeté');
  });

  test('deux répartitions nommées, dans la feuille : motifs et genres de contenu', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-chart="reasons"]')).toBeNull();
    const sheet = await openStats(host);
    expect(sheet?.querySelector('[data-admin-chart="reasons"]')?.textContent).toContain('Harcèlement');
    expect(sheet?.querySelector('[data-admin-chart="kinds"]')?.textContent).toContain('Message');
    expect(sheet?.querySelector('[data-admin-chart="reasons"]')?.textContent).toContain('Le plus fréquent : Harcèlement (20).');
  });

  test('l’échec des statistiques n’enlève ni la liste ni les puces ; « Réessayer » relit', async () => {
    let calls = 0;
    const { deps } = scripted({
      list: () => page(ROWS),
      stats: () => (++calls <= 2 ? { ok: false, status: 500, error: 'boom' } : resultatServi(servedStats())),
    });
    const host = await open(deps);

    expect(rowIds(host)).toHaveLength(ROWS.length);
    expect(chip(host, 'pending')?.textContent).not.toContain('12');
    const sheet = await openStats(host);
    expect(sheet?.querySelector('[data-admin-stat="average"][data-admin-stat-state="error"]')).not.toBeNull();

    await mounter.click(sheet?.querySelector<HTMLElement>('[data-admin-stat="average"] [data-admin-retry]') ?? null);

    expect(chip(host, 'pending')?.textContent).toContain('12');
  });
});

describe('filtres, tri et pagination — dans l’adresse, jamais au-delà de la liste blanche', () => {
  test('les filtres de l’adresse partent à la passerelle ; la période devient createdAfter', async () => {
    const { deps, paths } = scripted({ list: () => page(ROWS) });
    await open(deps, '/admin/reports?status=under_review&reportType=spam&reportedType=user&assigned=none&period=7d');

    const path = listPaths(paths)[0] ?? '';
    for (const expected of ['status=under_review', 'reportType=spam', 'reportedType=user', 'assigned=none', 'createdAfter=2026-09-23T12%3A00%3A00.000Z']) {
      expect(path).toContain(expected);
    }
  });

  test('un filtre inconnu de l’adresse n’atteint jamais la passerelle', async () => {
    const { deps, paths } = scripted({ list: () => page(ROWS) });
    await open(deps, '/admin/reports?status=archived&sort=reporterName&reportedEntityId=../x&q=secret');

    const path = listPaths(paths)[0] ?? '';
    expect(path).not.toContain('archived');
    expect(path).not.toContain('reporterName');
    expect(path).not.toContain('reportedEntityId');
    expect(path).not.toContain('secret');
    expect(path).toContain('sortBy=createdAt');
  });

  test('choisir un statut dans la barre réécrit l’adresse et relit la liste', async () => {
    const { deps, paths } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    await mounter.click(host.querySelector<HTMLElement>('[data-admin-filters-more]'));
    typeInto(document.querySelector<HTMLSelectElement>('[data-admin-filters-sheet] [data-admin-filter="reportType"]'), 'harassment');
    await mounter.settle();

    expect(window.location.search).toBe('?reportType=harassment');
    expect(listPaths(paths).at(-1)).toContain('reportType=harassment');
  });

  test('aucun champ de recherche : la passerelle n’en sert pas', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-search]')).toBeNull();
    expect(host.querySelectorAll('[data-admin-filter]')).toHaveLength(0);
    await mounter.click(host.querySelector<HTMLElement>('[data-admin-filters-more]'));
    expect(document.querySelectorAll('[data-admin-filters-sheet] [data-admin-filter]')).toHaveLength(4);
  });

  test('trier par « Reçu » inverse l’ordre ; trier par « Résolu » passe la clé resolvedAt', async () => {
    const { deps, paths } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    await mounter.click(host.querySelector<HTMLElement>('[data-admin-sort="createdAt"]'));
    expect(listPaths(paths).at(-1)).toContain('sortOrder=asc');

    await mounter.click(host.querySelector<HTMLElement>('[data-admin-sort="resolvedAt"]'));
    expect(listPaths(paths).at(-1)).toContain('sortBy=resolvedAt');
  });

  test('« Suivants » avance d’une page par offset', async () => {
    const { deps, paths } = scripted({ list: () => page(ROWS, 45, true) });
    const host = await open(deps);

    await mounter.click(host.querySelector<HTMLElement>('[data-admin-list-next]'));

    expect(listPaths(paths).at(-1)).toContain('offset=20');
    expect(window.location.search).toContain('offset=20');
  });

  test('le total servi n’est dit qu’une fois, par le pied de liste', async () => {
    const { deps } = scripted({ list: () => page(ROWS, 57, true) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-toolbar-count]')).toBeNull();
    expect(host.querySelector('[data-admin-list-range]')?.textContent).toContain('57');
  });

  test('« tous les signalements de CET élément » : le filtre par identifiant part, se dit, et se retire', async () => {
    const { deps, paths } = scripted({ list: () => page(ROWS) });
    const host = await open(deps, `/admin/reports?reportedEntityId=${OBJECT_ID(2)}`);

    expect(listPaths(paths)[0]).toContain(`reportedEntityId=${OBJECT_ID(2)}`);
    expect(host.querySelector('[data-admin-notice="info"]')?.textContent).toContain('Signalements qui visent un seul élément');

    await mounter.click(host.querySelector<HTMLElement>('[data-admin-notice] [data-admin-list-reset]'));

    expect(window.location.search).toBe('');
    expect(listPaths(paths).at(-1)).not.toContain('reportedEntityId');
  });
});

describe('les états dessinés', () => {
  test('vide absolu : « Aucun signalement » et ce qui le fera arriver', async () => {
    const { deps } = scripted({ list: () => page([]), stats: () => resultatServi(servedStats({ totalReports: 0 })) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-empty]')?.textContent).toContain('Aucun signalement');
    expect(host.querySelector('[data-admin-empty]')?.textContent).not.toContain('Quand un membre signale');
  });

  test('vide filtré : le dit, et « Réinitialiser » retire les filtres', async () => {
    const { deps } = scripted({ list: (path) => (path.includes('status=pending') ? page([]) : page(ROWS)) });
    const host = await open(deps, '/admin/reports?status=pending');

    expect(host.querySelector('[data-admin-empty]')?.textContent).toContain('Aucun signalement pour ces filtres');

    await mounter.click(host.querySelector<HTMLElement>('[data-admin-empty] [data-admin-list-reset]'));

    expect(window.location.search).toBe('');
    expect(rowIds(host)).toHaveLength(ROWS.length);
  });

  test('squelette tant que la liste est en vol — jamais un spinner sur des données déjà là', async () => {
    const { deps } = scripted({ list: () => new Promise<never>(() => undefined) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-list-skeleton]')).not.toBeNull();
  });

  test('erreur sans données : « Réessayer » relit la passerelle', async () => {
    let calls = 0;
    const { deps } = scripted({ list: () => (++calls === 1 ? { ok: false, status: 500, error: 'boom' } : page(ROWS)) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-list] [data-admin-error]')).not.toBeNull();

    await mounter.click(host.querySelector<HTMLElement>('[data-admin-list] [data-admin-error] [data-admin-retry]'));

    expect(rowIds(host)).toHaveLength(ROWS.length);
  });

  test('refus (403) : un bloc refusé, pas une panne', async () => {
    const { deps } = scripted({ list: () => ({ ok: false, status: 403, error: 'Forbidden' }) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-list] [data-admin-denied-inline]')).not.toBeNull();
    expect(host.querySelector('[data-admin-list] [data-admin-error]')).toBeNull();
  });
});

/**
 * **LE TRI DES CARTES** (#8876) — sous le seuil du tableau il n'y a plus d'en-tête à cliquer : sans
 * « Trier par », une liste ne se triait qu'au tableau. Le contrôle est celui du kit (`AdminSortControl`),
 * il liste les colonnes triables et inverse l'ordre.
 */
describe('le tri des cartes — « Trier par » du kit', () => {
  test('le « Trier par » étiqueté liste les colonnes triables, et choisir une autre clé réécrit la liste', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    const control = host.querySelector('[data-admin-sort-control]');
    expect(control).not.toBeNull();
    expect(control?.querySelector('label')?.textContent).toContain('Trier par');
    const select = control?.querySelector<HTMLSelectElement>('[data-admin-sort-select]');
    expect([...(select?.querySelectorAll('option') ?? [])].map((option) => option.value)).toEqual(['createdAt', 'resolvedAt', 'updatedAt']);

    typeInto(select ?? null, 'updatedAt');
    await mounter.settle();
    expect(window.location.search).toContain('sort=updatedAt');
  });

  test('le bouton inverse l’ordre et dit l’ordre courant', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    const direction = host.querySelector<HTMLButtonElement>('[data-admin-sort-direction]');
    expect(direction?.getAttribute('aria-label')).toContain('actuellement');
    const before = direction?.getAttribute('data-admin-sort-direction');
    await mounter.click(direction);
    await mounter.settle();
    expect(host.querySelector('[data-admin-sort-direction]')?.getAttribute('data-admin-sort-direction')).not.toBe(before);
  });

  test('le contrôle se cache dès que le tableau, qui porte les mêmes tris, s’affiche (seuil de conteneur)', async () => {
    const { deps } = scripted({ list: () => page(ROWS) });
    const host = await open(deps);

    expect(host.querySelector('[data-admin-sort-control]')?.className).toContain('@3xl:hidden');
  });
});
