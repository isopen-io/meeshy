/** #26949 — le droit d'exporter hors du Kernel, lu sur le registre de Gloire, la place du Mythe et le rôle du compte. */
import { kernelExportRight } from '../kernel-export-right';

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const AMBASSADOR = 130_000;

type World = { readonly role?: string; readonly glory?: number; readonly seat?: { readonly number: number; readonly edition: number }; readonly broken?: 'user' | 'glory' | 'seat' };

const worldOf = ({ role = 'USER', glory = 0, seat, broken }: World) => {
  const mine = <T>(name: World['broken'], value: T) => jest.fn(async ({ where }: { readonly where: { readonly id?: string; readonly userId?: string } }) => {
    if (broken === name) throw new Error('base muette');
    return (where.id ?? where.userId) === USER ? value : null;
  });
  return {
    user: { findUnique: mine('user', { role }) },
    gloryLedger: { aggregate: mine('glory', { _sum: { delta: glory } }) },
    mythicSeat: { findUnique: mine('seat', seat ?? null) },
  };
};

const mayExport = (world: World) => kernelExportRight(worldOf(world) as never)(USER);

describe('le droit d’exporter hors du Kernel', () => {
  it('manque un point de Gloire sous Ambassadeur, et vient au seuil', async () => {
    expect([await mayExport({ glory: AMBASSADOR - 1 }), await mayExport({ glory: AMBASSADOR })]).toEqual([false, true]);
  });

  it('suit une place du Mythe, quelle que soit la Gloire', async () => {
    expect(await mayExport({ seat: { number: 3, edition: 7 } })).toBe(true);
  });

  it('revient sans Gloire à un modérateur et au-dessus, jamais à AUDIT ni ANALYST', async () => {
    const answers = await Promise.all(['ADMIN', 'BIGBOSS', 'MODERATOR', 'AUDIT', 'ANALYST'].map((role) => mayExport({ role })));
    expect(answers).toEqual([true, true, true, false, false]);
  });

  it('une lecture qui échoue ferme l’export, sans rien lever', async () => {
    const answers = await Promise.all((['user', 'glory', 'seat'] as const).map((broken) => mayExport({ glory: AMBASSADOR, broken })));
    expect(answers).toEqual([false, false, false]);
  });
});
