import { describe, expect, test } from 'bun:test';
import { CONVERSATION_DEFAULT_WALLPAPERS, SIGNATURE_WALLPAPER_PACK } from '@meeshy/shared/types/conversation-appearance';

import { cachedSignatureWallpaper, loadSignatureWallpaper } from './signature-wallpaper';
import { findWallpaperDesign } from './wallpaper-catalog';

describe('le fond signature d’un type se charge seul (#24363)', () => {
  test('chaque fond par défaut se charge depuis son propre fichier, identique au catalogue', async () => {
    for (const key of new Set(Object.values(CONVERSATION_DEFAULT_WALLPAPERS))) {
      const design = await loadSignatureWallpaper(key);
      expect(design).toEqual(findWallpaperDesign(SIGNATURE_WALLPAPER_PACK, key));
    }
  });

  test('une fois chargé, il se relit sans attente : le fil rouvert ne repasse pas par la couche d’attente', async () => {
    await loadSignatureWallpaper('signature-bulles');
    expect(cachedSignatureWallpaper('signature-bulles')?.key).toBe('signature-bulles');
  });

  test('une clé hors des fonds par défaut ne charge rien', async () => {
    expect(await loadSignatureWallpaper('chevrons')).toBeUndefined();
    expect(cachedSignatureWallpaper('chevrons')).toBeUndefined();
  });
});
