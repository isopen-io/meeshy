import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PostActionOutcome } from '@/lib/api/publication-actions';
import type { ReportOutcome, ReportReason } from '@/lib/api/reports';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStoryActs } from './story-acts';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

/**
 * La feuille d'actes est PARESSEUSE (`PublicationActSheetLazy`) : sa première ouverture attend un `import()`, qui
 * tient plus d'un tour quand la suite entière charge la machine. On touche ce qu'elle montre une fois qu'il est là.
 */
const touchInSheet = async (host: HTMLElement, selector: string): Promise<void> => {
  await mounter.settleUntil(() => host.ownerDocument.querySelector(selector) !== null, `la feuille d'actes montre ${selector}`);
  await mounter.click(host.ownerDocument.querySelector<HTMLElement>(selector));
};

type ProbeProps = {
  readonly isMine: boolean;
  readonly visitor?: boolean;
  readonly journal: string[];
  readonly reportOutcome?: ReportOutcome;
  readonly deleteOutcome?: PostActionOutcome;
};

function Probe({ isMine, visitor = false, journal, reportOutcome = 'done', deleteOutcome = 'done' }: ProbeProps) {
  const acts = useStoryActs({
    storyId: 's-1',
    isMine,
    visitor,
    authorName: 'Amie',
    announce: (message) => journal.push(`announce:${message}`),
    onDeleted: (notice) => journal.push(`closed:${notice}`),
    report: async (id: string, reason: ReportReason) => {
      journal.push(`report:${id}:${reason}`);
      return reportOutcome;
    },
    remove: async (id: string) => {
      journal.push(`delete:${id}`);
      return deleteOutcome;
    },
  });
  return (
    <div>
      {acts.onReport === undefined ? null : (
        <button type="button" data-probe-report onClick={acts.onReport}>
          report
        </button>
      )}
      {acts.onDelete === undefined ? null : (
        <button type="button" data-probe-delete onClick={acts.onDelete}>
          delete
        </button>
      )}
      {acts.sheet}
    </div>
  );
}

describe('useStoryActs — signaler la story d’autrui, supprimer la sienne', () => {
  test('« Signaler » n’est offert que sur la story d’autrui, « Supprimer » que sur la sienne', async () => {
    const autrui = await mounter.mount(<Probe isMine={false} journal={[]} />);
    expect(autrui.querySelector('[data-probe-report]')).not.toBeNull();
    expect(autrui.querySelector('[data-probe-delete]')).toBeNull();
    mounter.unmountAll();
    const mienne = await mounter.mount(<Probe isMine journal={[]} />);
    expect(mienne.querySelector('[data-probe-report]')).toBeNull();
    expect(mienne.querySelector('[data-probe-delete]')).not.toBeNull();
  });

  test('un visiteur sans compte ne se voit offrir ni « Signaler » ni « Supprimer » : la passerelle les lui refuserait', async () => {
    const host = await mounter.mount(<Probe isMine={false} visitor journal={[]} />);
    expect(host.querySelector('[data-probe-report]')).toBeNull();
    expect(host.querySelector('[data-probe-delete]')).toBeNull();
  });

  test('signaler : le motif choisi part avec la story, et l’issue se dit', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<Probe isMine={false} journal={journal} />);
    await mounter.click(host.querySelector('[data-probe-report]'));
    await touchInSheet(host, '[data-report-reason="spam"]');
    await mounter.settle();
    expect(journal).toEqual(['report:s-1:spam', 'announce:Signalement envoyé']);
    expect(host.ownerDocument.querySelector('[data-report-reason]')).toBeNull();
  });

  test('supprimer passe par une confirmation destructive, puis ferme le lecteur en emportant « Story supprimée » (#21855)', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<Probe isMine journal={journal} />);
    await mounter.click(host.querySelector('[data-probe-delete]'));
    expect(journal).toEqual([]);
    await touchInSheet(host, '[data-confirm-dialog="my-story-delete"] [data-confirm="confirm"]');
    await mounter.settle();
    expect(journal).toEqual(['delete:s-1', 'closed:Story supprimée']);
  });

  test('une suppression refusée laisse le lecteur ouvert et dit le refus', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<Probe isMine journal={journal} deleteOutcome="failed" />);
    await mounter.click(host.querySelector('[data-probe-delete]'));
    await touchInSheet(host, '[data-confirm-dialog="my-story-delete"] [data-confirm="confirm"]');
    await mounter.settle();
    expect(journal).toEqual(['delete:s-1', 'announce:Échec de la suppression']);
  });
});
