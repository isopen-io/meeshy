import { describe, expect, it } from 'vitest';

import * as duration from './ephemeral-burn-duration';
import * as law from './ephemeral-burn';

/**
 * La DURÉE de la combustion (#17941) vit dans son propre module : le socle du
 * web la lit dès la première peinture (la minuterie de retrait du socket), et
 * il ne doit pas embarquer avec elle le vent, le front et les trois temps, que
 * seul le moteur de la combustion lit, chargé à la demande.
 */
describe('ephemeral-burn-duration — la durée, sans le reste de la loi', () => {
  it('rend la même durée que la loi, pleine ou fondue', () => {
    expect(duration.EPHEMERAL_BURN_FULL_MS).toBe(law.EPHEMERAL_BURN_FULL_MS);
    expect(duration.EPHEMERAL_BURN_FADE_MS).toBe(law.EPHEMERAL_BURN_FADE_MS);
    expect(duration.ephemeralBurnDurationMs(false)).toBe(law.ephemeralBurnDurationMs(false));
    expect(duration.ephemeralBurnDurationMs(true)).toBe(law.ephemeralBurnDurationMs(true));
  });

  it('n’exporte que la durée', () => {
    expect(Object.keys(duration).sort()).toEqual(['EPHEMERAL_BURN_FADE_MS', 'EPHEMERAL_BURN_FULL_MS', 'ephemeralBurnDurationMs']);
  });
});
