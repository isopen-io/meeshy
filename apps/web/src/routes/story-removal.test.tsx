import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { PostActionOutcome } from '@/lib/api/publication-actions';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStoryRemoval } from './story-removal';

/**
 * #11150 — « RETIRER » UNE STORY D'UN AUTRE : offert à la modération de
 * plateforme seule, jamais sur la sienne ; le motif demandé, le lecteur se
 * referme tout de suite, l'issue s'annonce (refus compris).
 */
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

function Probe(props: { readonly role: string | null; readonly isMine: boolean; readonly outcome: PostActionOutcome; readonly journal: string[] }) {
  const { role, isMine, outcome, journal } = props;
  const removal = useStoryRemoval({
    storyId: 's-1',
    isMine,
    platformRole: role,
    announce: (message) => journal.push(`announce:${message}`),
    onRemoved: (notice) => journal.push(`closed:${notice}`),
    remove: async (id, reason) => {
      journal.push(`remove:${id}:${reason}`);
      return outcome;
    },
  });
  return (
    <div>
      {removal.onRemove === undefined ? null : (
        <button type="button" data-probe-remove onClick={removal.onRemove}>
          remove
        </button>
      )}
      {removal.sheet}
    </div>
  );
}

const fill = async (host: HTMLElement, text: string) => {
  mounter.type(host.ownerDocument, '[data-content-removal-reason]', text);
  await mounter.click(host.ownerDocument.querySelector('[data-content-removal="confirm"]'));
};

describe('useStoryRemoval', () => {
  test('offert à MODERATOR, ADMIN, BIGBOSS sur la story d’un autre — jamais sur la sienne ni sans le rôle', async () => {
    for (const role of ['MODERATOR', 'ADMIN', 'BIGBOSS']) {
      expect((await mounter.mount(<Probe role={role} isMine={false} outcome="done" journal={[]} />)).querySelector('[data-probe-remove]')).not.toBeNull();
    }
    expect((await mounter.mount(<Probe role="ADMIN" isMine outcome="done" journal={[]} />)).querySelector('[data-probe-remove]')).toBeNull();
    expect((await mounter.mount(<Probe role="USER" isMine={false} outcome="done" journal={[]} />)).querySelector('[data-probe-remove]')).toBeNull();
    expect((await mounter.mount(<Probe role={null} isMine={false} outcome="done" journal={[]} />)).querySelector('[data-probe-remove]')).toBeNull();
  });

  test('le motif saisi, la story part avec son motif, et le lecteur se referme en EMPORTANT l’issue (#21855)', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<Probe role="ADMIN" isMine={false} outcome="done" journal={journal} />);
    await mounter.click(host.querySelector('[data-probe-remove]'));
    await fill(host, ' Nudité ');
    await mounter.settle();
    expect(journal).toEqual(['remove:s-1:Nudité', 'closed:Contenu retiré']);
  });

  test('un refus de la passerelle se dit, et le lecteur reste sur la story', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<Probe role="ADMIN" isMine={false} outcome="failed" journal={journal} />);
    await mounter.click(host.querySelector('[data-probe-remove]'));
    await fill(host, 'Nudité');
    await mounter.settle();
    expect(journal).toEqual(['remove:s-1:Nudité', 'announce:Le retrait a été refusé : le contenu est revenu.']);
  });

  test('pendant l’attente, la feuille est occupée : la confirmation ne repart pas deux fois', async () => {
    const journal: string[] = [];
    let answer: (outcome: PostActionOutcome) => void = () => undefined;
    function Waiting() {
      const removal = useStoryRemoval({
        storyId: 's-1',
        isMine: false,
        platformRole: 'ADMIN',
        announce: (message) => journal.push(`announce:${message}`),
        onRemoved: (notice) => journal.push(`closed:${notice}`),
        remove: (id) => {
          journal.push(`remove:${id}`);
          return new Promise<PostActionOutcome>((resolve) => {
            answer = resolve;
          });
        },
      });
      return (
        <div>
          {removal.onRemove === undefined ? null : (
            <button type="button" data-probe-remove onClick={removal.onRemove}>
              remove
            </button>
          )}
          {removal.sheet}
        </div>
      );
    }
    const host = await mounter.mount(<Waiting />);
    await mounter.click(host.querySelector('[data-probe-remove]'));
    await fill(host, 'Nudité');
    const confirm = host.ownerDocument.querySelector<HTMLButtonElement>('[data-content-removal="confirm"]');
    expect(confirm?.disabled).toBe(true);
    expect(confirm?.getAttribute('aria-busy')).toBe('true');
    await mounter.click(confirm);
    expect(journal).toEqual(['remove:s-1']);
    answer('done');
    await mounter.settle();
    expect(journal).toEqual(['remove:s-1', 'closed:Contenu retiré']);
  });
});

function PrivateProbe(props: { readonly role: string | null; readonly isMine: boolean; readonly ok: boolean; readonly journal: string[] }) {
  const { role, isMine, ok, journal } = props;
  const removal = useStoryRemoval({
    storyId: 's-1',
    authorId: 'u-autre',
    isMine,
    platformRole: role,
    announce: (message) => journal.push(`announce:${message}`),
    onRemoved: (notice) => journal.push(`closed:${notice}`),
    makePrivate: async (params) => {
      journal.push(`private:${params.authorId}:${params.postId}:${params.reason}`);
      return ok;
    },
  });
  return (
    <div>
      {removal.onMakePrivate === undefined ? null : (
        <button type="button" data-probe-private onClick={removal.onMakePrivate}>
          private
        </button>
      )}
      {removal.sheet}
    </div>
  );
}

describe('useStoryRemoval — « Rendre privée », comme le menu d’iOS', () => {
  test('offert aux mêmes rôles que « Retirer », jamais sur la sienne', async () => {
    expect((await mounter.mount(<PrivateProbe role="MODERATOR" isMine={false} ok journal={[]} />)).querySelector('[data-probe-private]')).not.toBeNull();
    expect((await mounter.mount(<PrivateProbe role="ADMIN" isMine ok journal={[]} />)).querySelector('[data-probe-private]')).toBeNull();
    expect((await mounter.mount(<PrivateProbe role="USER" isMine={false} ok journal={[]} />)).querySelector('[data-probe-private]')).toBeNull();
  });

  test('le motif saisi, la story passe en privé, l’issue s’annonce et le lecteur reste ouvert', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<PrivateProbe role="ADMIN" isMine={false} ok journal={journal} />);
    await mounter.click(host.querySelector('[data-probe-private]'));
    expect(host.ownerDocument.querySelector('[data-content-removal-sheet]')?.textContent).toContain('Rendre privée');
    await fill(host, 'Hors charte');
    await mounter.settle();
    expect(journal).toEqual(['private:u-autre:s-1:Hors charte', 'announce:Story rendue privée']);
  });

  test('un refus se dit', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<PrivateProbe role="ADMIN" isMine={false} ok={false} journal={journal} />);
    await mounter.click(host.querySelector('[data-probe-private]'));
    await fill(host, 'Hors charte');
    await mounter.settle();
    expect(journal).toEqual(['private:u-autre:s-1:Hors charte', 'announce:La story n’a pas pu être rendue privée.']);
  });
});
