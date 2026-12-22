import { describe, expect, test } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';

import { createHttpTransport } from '@/lib/api/http';
import { deletePost } from '@/lib/api/publication-actions';
import { loadStoryTray } from '@/lib/api/stories';

const transport = createHttpTransport({
  base: '',
  fetchImpl: (async () => {
    throw new Error('aucun appel réseau sous fixtures');
  }) as unknown as typeof fetch,
});
const deps = { source: 'fixtures', transport } as const;

describe('une story supprimée en fixtures ne l’est que pour son témoin (#25872)', () => {
  test('un témoin supprime ma story', async () => {
    expect(await deletePost({ postId: 'st-mienne', deps: { ...deps, queryClient: new QueryClient() } })).toBe('done');
  });

  test('le témoin suivant la retrouve dans le plateau', async () => {
    const tray = await loadStoryTray(deps);
    expect(tray.ok ? tray.data.map((story) => story.id) : []).toContain('st-mienne');
  });
});
