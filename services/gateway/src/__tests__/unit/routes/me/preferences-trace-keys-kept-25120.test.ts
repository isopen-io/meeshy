/**
 * Mode fantôme (#25120) : les quatre clés de trace nées avec lui
 * (`showDeliveryReceipts`, `showStoryViews`, `showConversationPresence`,
 * `showMediaConsumption`) sont inconnues des clients livrés avant lui. Un tel client
 * REMPLACE le bloc de confidentialité entier (`PUT` d'alias) sans les nommer : sans
 * `keptWhenUnnamed`, chaque réglage voisin écrit depuis un vieil appareil rouvrait
 * en silence ce que la personne a tu sur un appareil à jour.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { TRACE_PREFERENCE_KEY } from '@meeshy/shared/utils/trace-visibility';
import { keepUnnamedKeys } from '../../../../routes/me/preferences/preference-registry';

const USER = '507f1f77bcf86cd799439011';

const prismaWith = (privacy: Record<string, unknown> | null) => ({
  userPreferences: { findUnique: async () => (privacy ? { privacy } : null) },
  userPreference: { findMany: async () => [] },
});

const NEW_TRACE_KEYS = ['showDeliveryReceipts', 'showStoryViews', 'showConversationPresence', 'showMediaConsumption'] as const;

describe('keptWhenUnnamed — un vieux client ne rouvre pas une trace tue', () => {
  it('les quatre clés nées avec le mode fantôme sont bien des clés de la loi', () => {
    const lawKeys = new Set<string>(Object.values(TRACE_PREFERENCE_KEY));
    NEW_TRACE_KEYS.forEach((key) => expect(lawKeys.has(key)).toBe(true));
  });

  it.each(NEW_TRACE_KEYS)('un remplacement qui ne nomme pas %s garde le refus stocké', async (key) => {
    const doc = await keepUnnamedKeys(
      prismaWith({ showLastSeen: true, [key]: false }) as never,
      USER,
      'privacy',
      { showLastSeen: false },
      { showLastSeen: false }
    );
    expect(doc).toEqual({ showLastSeen: false, [key]: false });
  });

  it('un remplacement qui NOMME la clé l’emporte', async () => {
    const doc = await keepUnnamedKeys(
      prismaWith({ showStoryViews: false }) as never,
      USER,
      'privacy',
      { showStoryViews: true },
      { showStoryViews: true }
    );
    expect(doc).toEqual({ showStoryViews: true });
  });
});
