/**
 * #20697 — une alerte « un Sang s'approche » disait où était l'émetteur : elle s'efface chez chaque
 * lecteur à qui il cesse de se montrer, et pas seulement quand il efface son historique ou retire la
 * proximité. Le fantôme (global ou ciblé) posé APRÈS une alerte la retire chez ceux qu'il masque ;
 * un fantôme levé, ou qui ne masque personne, ne touche à rien.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { BLOOD_PROXIMITY_NOTIFICATION_TYPE } from '@meeshy/shared/types/blood-location';
import { updateBloodLocationSettings } from '../../../../services/bloodLocation/bloodLocationService';
import { AUTRE_SANG, MOI, SANG, T0, bloodWorldAvecConsentements } from '../../../helpers/blood-location-world';

const alerte = (id: string, userId: string, acteur: string) => ({
  id,
  userId,
  type: BLOOD_PROXIMITY_NOTIFICATION_TYPE,
  actor: { id: acteur },
  expiresAt: new Date(T0 + 3_600_000),
  delivery: { pushSent: true },
});

const monde = () =>
  bloodWorldAvecConsentements({
    notifications: [
      alerte('sang-chez-moi', MOI, SANG),
      alerte('sang-chez-autre', AUTRE_SANG, SANG),
      alerte('autre-chez-moi', MOI, AUTRE_SANG),
      alerte('moi-chez-sang', SANG, MOI),
    ],
  });

const restantes = (w: ReturnType<typeof monde>) => w.notifications.rows().map((row) => row.id).sort();

describe('#20697 — le fantôme efface les alertes de proximité chez ceux qu\'il masque', () => {
  it('global : chaque alerte qui me nomme chez un Sang masqué part, celles de ma cloche restent', async () => {
    const w = monde();
    await expect(updateBloodLocationSettings(w.deps, SANG, { ghost: true })).resolves.toEqual({ ok: true });

    expect(restantes(w)).toEqual(['autre-chez-moi', 'moi-chez-sang']);
  });

  it('ciblé : seule l\'alerte chez la personne masquée part', async () => {
    const w = monde();
    await updateBloodLocationSettings(w.deps, SANG, { ghost: true, userId: MOI });

    expect(restantes(w)).toEqual(['autre-chez-moi', 'moi-chez-sang', 'sang-chez-autre']);
  });

  it('lever le fantôme ne retire rien', async () => {
    const w = monde();
    await updateBloodLocationSettings(w.deps, SANG, { ghost: false });
    await updateBloodLocationSettings(w.deps, SANG, { ghost: false, userId: MOI });

    expect(restantes(w)).toEqual(['autre-chez-moi', 'moi-chez-sang', 'sang-chez-autre', 'sang-chez-moi']);
  });

  it('un rayon réglé sans fantôme ne retire rien', async () => {
    const w = monde();
    await updateBloodLocationSettings(w.deps, SANG, { userId: MOI, proximityRadiusMeters: 800 });

    expect(restantes(w)).toEqual(['autre-chez-moi', 'moi-chez-sang', 'sang-chez-autre', 'sang-chez-moi']);
  });

  it('un retrait en panne ne fait pas échouer le réglage : le fantôme est posé, la panne est journalisée', async () => {
    const w = monde();
    const pannes: unknown[] = [];
    const deps = { ...w.deps, report: (e: unknown) => pannes.push(e), retractProximityNotices: async () => { throw new Error('base injoignable'); } };

    await expect(updateBloodLocationSettings(deps, SANG, { ghost: true, userId: MOI })).resolves.toEqual({ ok: true });
    expect(w.settings.rows.find((row) => row.ownerId === SANG && row.otherId === MOI)?.ghostAt).toBeInstanceOf(Date);
    expect(pannes).toHaveLength(1);
  });
});
