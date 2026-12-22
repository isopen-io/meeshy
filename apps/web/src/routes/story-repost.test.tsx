import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { RepostResult } from '@/lib/api/publication-repost';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useStoryRepost } from './story-repost';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  // La feuille est un chunk paresseux : chargé d'avance, le premier toucher ne court plus contre lui.
  await import('./publication-act-sheets');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

function Probe({ isMine, result, journal }: { readonly isMine: boolean; readonly result: RepostResult; readonly journal: string[] }) {
  const repost = useStoryRepost({
    storyId: 's-1',
    isMine,
    announce: (message) => journal.push(`announce:${message}`),
    repost: async (id) => {
      journal.push(`repost:${id}`);
      return result;
    },
  });
  return (
    <div>
      {repost.handlers.repost === undefined ? null : (
        <button type="button" data-probe-repost onClick={repost.handlers.repost}>
          repost
        </button>
      )}
      {repost.sheet}
    </div>
  );
}

const confirm = (host: HTMLElement) => host.ownerDocument.querySelector<HTMLButtonElement>('[data-confirm-dialog="post-repost"] [data-confirm="confirm"]');

describe('useStoryRepost — « Republier » au rail de la story d’autrui', () => {
  test('offert sur la story d’autrui seulement', async () => {
    const autrui = await mounter.mount(<Probe isMine={false} result={{ ok: true }} journal={[]} />);
    expect(autrui.querySelector('[data-probe-repost]')).not.toBeNull();
    mounter.unmountAll();
    const mienne = await mounter.mount(<Probe isMine result={{ ok: true }} journal={[]} />);
    expect(mienne.querySelector('[data-probe-repost]')).toBeNull();
  });

  test('le tap ne republie pas : il demande confirmation, et seule la confirmation republie puis le dit', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(<Probe isMine={false} result={{ ok: true, notice: 'feed.post.repost.success' }} journal={journal} />);
    await mounter.click(host.querySelector('[data-probe-repost]'));
    expect(journal).toEqual([]);
    expect(confirm(host)).not.toBeNull();
    await mounter.click(confirm(host));
    await mounter.settle();
    expect(journal).toEqual(['repost:s-1', 'announce:Repartage']);
    expect(confirm(host)).toBeNull();
  });

  test('un refus d’audience se dit avec sa raison', async () => {
    const journal: string[] = [];
    const host = await mounter.mount(
      <Probe isMine={false} result={{ ok: false, message: 'feed.post.repost.audience', issue: 'refused' }} journal={journal} />,
    );
    await mounter.click(host.querySelector('[data-probe-repost]'));
    await mounter.click(confirm(host));
    await mounter.settle();
    expect(journal).toEqual(['repost:s-1', 'announce:Cette audience élargirait la diffusion d’origine']);
  });
});
