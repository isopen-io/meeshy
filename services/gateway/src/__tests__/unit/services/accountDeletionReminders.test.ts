/**
 * #23314 — le rappel hebdomadaire extrait de `MaintenanceService` (budget de
 * taille). Témoin de CARACTÉRISATION : un déménagement est précisément l'endroit
 * où un comportement dérive en silence, et celui-ci porte un INTERRUPTEUR qu'il
 * ne faut pas perdre.
 *
 * Ce qui se garde ici :
 * - la sélection porte l'ÉGALITÉ NUE `lastReminderAt: null`, qui est ce qui
 *   tient la passe inerte (aucun créateur ne pose la colonne ; sur MongoDB
 *   cette forme n'apparie pas un champ ABSENT). La « réparer » enverrait un
 *   courriel à `…@deleted.meeshy.invalid` tous les sept jours sans fin — c'est
 *   la décision du porteur #19900, pas un correctif de passage ;
 * - sans service d'e-mail, rien ne part et RIEN ne s'écrit ;
 * - un rappel qui part a d'abord TOURNÉ ses deux jetons et incrémenté son
 *   compteur ;
 * - un destinataire qui échoue ne fait pas tomber la fournée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

import { sendDueAccountDeletionReminders } from '../../../services/accountDeletionReminders';

const NOW = new Date('2026-12-11T21:00:00.000Z');

const candidate = (id: string, email: string | null) => ({
  id,
  userId: `u-${id}`,
  gracePeriodEndsAt: new Date('2026-11-11T00:00:00.000Z'),
  reminderCount: 2,
  user: email === null ? null : { email, displayName: 'Ada', firstName: 'Ada', systemLanguage: 'fr' },
});

const depsOf = (overrides: { readonly withEmail?: boolean; readonly failOn?: string; readonly due?: readonly unknown[] } = {}) => {
  // Le double DÉCLARE son argument : sans lui `mock.calls[0]` est typé tuple
  // VIDE, et `[0]` ne compile pas (`TS2493`, compté par le cliquet #6160).
  const update = jest.fn(async (_args: { data: Record<string, unknown> }) => ({}));
  const findMany = jest.fn(async (_args: unknown) => (overrides.due ?? []) as never);
  const sendAccountDeletionReminderEmail = jest.fn(async (data: { to: string }) => {
    if (overrides.failOn === data.to) throw new Error('relais indisponible');
    return { success: true };
  });
  const report = jest.fn();
  const note = jest.fn();
  return {
    deps: {
      prisma: { accountDeletionRequest: { update, findMany } },
      emailService: overrides.withEmail === false ? undefined : ({ sendAccountDeletionReminderEmail } as never),
      report,
      note,
    } as never,
    findMany,
    update,
    sendAccountDeletionReminderEmail,
    report,
    note,
  };
};

describe("le rappel hebdomadaire d'un compte en sursis (#23314, extrait)", () => {
  it("sélectionne sur l'ÉGALITÉ NUE — l'interrupteur de la passe (#19900), jamais un `isSet: false`", async () => {
    const h = depsOf();
    await sendDueAccountDeletionReminders(h.deps, NOW);

    const args = h.findMany.mock.calls[0]?.[0] as { where: Record<string, unknown>; include: unknown };
    expect(args.where['status']).toBe('GRACE_PERIOD_EXPIRED');
    expect(args.where['OR']).toEqual([
      { lastReminderAt: null },
      { lastReminderAt: { lt: new Date(NOW.getTime() - 7 * 24 * 60 * 60 * 1000) } },
    ]);
    expect(JSON.stringify(args.where)).not.toContain('isSet');
  });

  it('sert les quatre colonnes du Prisme de CADRAGE, plus le contact — la requête et la descente dans la MÊME fonction (#4642)', async () => {
    const h = depsOf();
    await sendDueAccountDeletionReminders(h.deps, NOW);

    const select = (h.findMany.mock.calls[0]?.[0] as { include: { user: { select: Record<string, unknown> } } }).include.user.select;
    expect(Object.keys(select).sort()).toEqual(
      ['customDestinationLanguage', 'deviceLocale', 'displayName', 'email', 'firstName', 'regionalLanguage', 'systemLanguage'].sort(),
    );
  });

  it("sans service d'e-mail, rien ne part et RIEN ne s'écrit", async () => {
    const h = depsOf({ withEmail: false, due: [candidate('a', 'ada@example.test')] });

    expect(await sendDueAccountDeletionReminders(h.deps, NOW)).toEqual({ candidates: 1, sent: 0 });

    expect(h.update).not.toHaveBeenCalled();
  });

  it('un rappel qui part a TOURNÉ ses deux jetons et incrémenté son compteur AVANT de poster', async () => {
    const h = depsOf({ due: [candidate('a', 'ada@example.test')] });

    expect(await sendDueAccountDeletionReminders(h.deps, NOW)).toEqual({ candidates: 1, sent: 1 });

    const written = (h.update.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(written['lastReminderAt']).toBe(NOW);
    expect(written['reminderCount']).toEqual({ increment: 1 });
    expect(String(written['confirmTokenHash'])).toMatch(/^[0-9a-f]{64}$/);
    expect(String(written['cancelTokenHash'])).toMatch(/^[0-9a-f]{64}$/);
    expect(written['confirmTokenHash']).not.toBe(written['cancelTokenHash']);
    expect(h.sendAccountDeletionReminderEmail).toHaveBeenCalledTimes(1);
  });

  it('une demande sans adresse est sautée sans écriture', async () => {
    const h = depsOf({ due: [candidate('a', null)] });

    expect(await sendDueAccountDeletionReminders(h.deps, NOW)).toEqual({ candidates: 1, sent: 0 });

    expect(h.update).not.toHaveBeenCalled();
    expect(h.sendAccountDeletionReminderEmail).not.toHaveBeenCalled();
  });

  it('un destinataire qui ÉCHOUE est rapporté et ne fait pas tomber la fournée', async () => {
    const h = depsOf({
      failOn: 'ada@example.test',
      due: [candidate('a', 'ada@example.test'), candidate('b', 'kwame@example.test')],
    });

    const { sent } = await sendDueAccountDeletionReminders(h.deps, NOW);

    expect(sent).toBe(1);
    expect(h.report).toHaveBeenCalledTimes(1);
  });
});
