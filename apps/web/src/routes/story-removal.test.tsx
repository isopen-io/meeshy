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

type ProbeProps = {
  readonly role: string | null;
  readonly isMine?: boolean;
  readonly visibility?: string | null;
  readonly ok?: boolean;
  readonly journal: string[];
};

function VisibilityProbe({ role, isMine = false, visibility = 'PUBLIC', ok = true, journal }: ProbeProps) {
  const removal = useStoryRemoval({
    storyId: 's-1',
    visibility,
    isMine,
    platformRole: role,
    openViewers: (id) => journal.push(`views:${id}`),
    announce: (message) => journal.push(`announce:${message}`),
    onRemoved: (notice) => journal.push(`closed:${notice}`),
    changeVisibility: async (params) => {
      journal.push(`visibility:${params.postId}:${params.visibility}:${String(params.reason)}`);
      return ok;
    },
  });
  return (
    <div>
      {removal.onViews === undefined ? null : <button type="button" data-probe-views onClick={removal.onViews} />}
      {removal.visibility === undefined ? null : <button type="button" data-probe-visibility onClick={removal.visibility.onSelect} />}
      {removal.sheet}
    </div>
  );
}

const probe = async (props: ProbeProps) => {
  const host = await mounter.mount(<VisibilityProbe {...props} />);
  for (let turn = 0; turn < 5; turn += 1) await mounter.settle();
  return host;
};
const entry = (host: HTMLElement, name: string) => host.querySelector<HTMLElement>(`[data-probe-${name}]`);
const pick = async (host: HTMLElement, visibility: string) => {
  await mounter.click(entry(host, 'visibility'));
  await mounter.settle();
  await mounter.click(host.ownerDocument.querySelector(`[data-moderation-audience="${visibility}"]`));
};
const accept = async (host: HTMLElement) => {
  await mounter.click(host.ownerDocument.querySelector('[data-content-removal="confirm"]'));
  await mounter.settle();
};

describe('useStoryRemoval — « Vues » et « Visibilité… » (#26973, #26974)', () => {
  test('offertes à MODERATOR, ADMIN et BIGBOSS sur la story d’un autre, à personne d’autre', async () => {
    for (const role of ['MODERATOR', 'ADMIN', 'BIGBOSS']) {
      const host = await probe({ role, journal: [] });
      expect(entry(host, 'views')).not.toBeNull();
      expect(entry(host, 'visibility')).not.toBeNull();
    }
    for (const props of [{ role: 'BIGBOSS', isMine: true }, { role: 'USER' }, { role: 'AUDIT' }, { role: null }]) {
      const host = await probe({ ...props, journal: [] });
      expect(entry(host, 'views')).toBeNull();
      expect(entry(host, 'visibility')).toBeNull();
    }
  });

  test('déjà privée ou d’audience inconnue : pas de « Visibilité… », « Vues » reste', async () => {
    for (const visibility of ['PRIVATE', 'INCONNUE', null]) {
      const host = await probe({ role: 'ADMIN', visibility, journal: [] });
      expect(entry(host, 'visibility')).toBeNull();
      expect(entry(host, 'views')).not.toBeNull();
    }
  });

  test('« Vues » ouvre la feuille des vues de la story regardée', async () => {
    const journal: string[] = [];
    await mounter.click(entry(await probe({ role: 'MODERATOR', journal }), 'views'));
    expect(journal).toEqual(['views:s-1']);
  });

  test('BIGBOSS, sans raison : le niveau change, rien ne dit que l’auteur est prévenu, le lecteur reste', async () => {
    const journal: string[] = [];
    const host = await probe({ role: 'BIGBOSS', journal });
    await pick(host, 'CLOSE');
    await accept(host);
    expect(journal).toEqual(['visibility:s-1:CLOSE:null', 'announce:Visibilité changée.']);
  });

  test('avec une raison, l’annonce dit que l’auteur est prévenu', async () => {
    const journal: string[] = [];
    const host = await probe({ role: 'BIGBOSS', journal });
    await pick(host, 'CLOSE');
    await fill(host, 'Hors charte');
    await mounter.settle();
    expect(journal).toEqual(['visibility:s-1:CLOSE:Hors charte', 'announce:Visibilité changée. L’auteur est prévenu.']);
  });

  test('ADMIN, sans raison : rien ne part en motif, l’annonce dit l’auteur prévenu', async () => {
    const journal: string[] = [];
    const host = await probe({ role: 'ADMIN', journal });
    await pick(host, 'CLOSE');
    await accept(host);
    expect(journal).toEqual(['visibility:s-1:CLOSE:null', 'announce:Visibilité changée. L’auteur est prévenu.']);
  });

  test('vers Privé, la story quitte l’écran', async () => {
    const journal: string[] = [];
    const host = await probe({ role: 'ADMIN', journal });
    await pick(host, 'PRIVATE');
    await fill(host, 'Hors charte');
    await mounter.settle();
    expect(journal).toEqual(['visibility:s-1:PRIVATE:Hors charte', 'closed:Visibilité changée. L’auteur est prévenu.']);
  });

  test('un refus se dit et laisse le lecteur ouvert', async () => {
    const journal: string[] = [];
    const host = await probe({ role: 'BIGBOSS', ok: false, journal });
    await pick(host, 'PRIVATE');
    await accept(host);
    expect(journal).toEqual(['visibility:s-1:PRIVATE:null', 'announce:La visibilité n’a pas pu être changée.']);
  });
});
