/**
 * LES LECTURES PARTAGÉES DES RATTRAPAGES (#26479) — les états demandés ensemble à la connexion ne relisent
 * pas chacun les mêmes liens et les mêmes comptes, et personne ne juge sur une lecture partie avant sa demande :
 * un blocage écrit pendant qu'une lecture court est vu de qui demande après lui.
 *
 * @jest-environment node
 */
import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { SHARED_READ_MAX_WAIT_MS, sharedReads } from '../../../../services/relations/sharedReads';

type Ligne = { readonly bloque: boolean };

/** Une table dont chaque lecture prend son instantané au départ et ne rend la main que sur `rendre()`. */
function base() {
  const etat = { bloque: false };
  const enCours: Array<{ readonly args: unknown; readonly rendre: () => void; readonly echouer: () => void }> = [];
  const findMany = (args: unknown): Promise<readonly Ligne[]> => {
    const lues = [{ ...etat }];
    return new Promise((resolve, reject) => {
      enCours.push({ args, rendre: () => resolve(lues), echouer: () => reject(new Error('base injoignable')) });
    });
  };
  const update = jest.fn(async (_args: unknown) => undefined);
  return { etat, enCours, db: { user: { findMany, update } }, update };
}

/** Laisse passer deux tours de boucle : ce qui devait partir est parti. */
const tours = async (): Promise<void> => {
  for (let i = 0; i < 2; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

afterEach(() => {
  jest.useRealTimers();
});

describe('les lectures partagées (#26479)', () => {
  it('les demandes faites ensemble n’en font qu’UNE, partie après elles : elle voit ce qui vient d’être écrit', async () => {
    const b = base();
    const premiere = sharedReads(b.db).user.findMany({ where: { id: 'a' } });
    b.etat.bloque = true;
    const seconde = sharedReads(b.db).user.findMany({ where: { id: 'a' } });
    await tours();
    expect(b.enCours).toHaveLength(1);
    b.enCours[0]!.rendre();
    expect(await Promise.all([premiere, seconde])).toEqual([[{ bloque: true }], [{ bloque: true }]]);
  });

  it('qui arrive pendant qu’une lecture court ne la rejoint pas : il partage la suivante, partie après lui', async () => {
    const b = base();
    const lire = () => sharedReads(b.db).user.findMany({ where: { id: 'a' } });
    const premiere = lire();
    await tours();
    b.etat.bloque = true;
    const suivantes = [lire(), lire(), lire()];
    await tours();
    expect(b.enCours).toHaveLength(1);

    b.enCours[0]!.rendre();
    await tours();
    expect(b.enCours).toHaveLength(2);
    b.enCours[1]!.rendre();

    expect(await premiere).toEqual([{ bloque: false }]);
    expect(await Promise.all(suivantes)).toEqual([[{ bloque: true }], [{ bloque: true }], [{ bloque: true }]]);
  });

  it('qui demande pendant la lecture suivante n’est pas servi par elle : elle est partie avant lui', async () => {
    const b = base();
    const lire = () => sharedReads(b.db).user.findMany({});
    void lire();
    await tours();
    void lire();
    b.enCours[0]!.rendre();
    await tours();
    b.etat.bloque = true;
    const tardive = lire();
    b.enCours[1]!.rendre();
    await tours();
    b.enCours[2]!.rendre();
    expect(await tardive).toEqual([{ bloque: true }]);
  });

  it('rien n’est gardé : une demande faite après la fin d’une lecture relit la base', async () => {
    const b = base();
    const lire = () => sharedReads(b.db).user.findMany({});
    const avant = lire();
    await tours();
    b.enCours[0]!.rendre();
    expect(await avant).toEqual([{ bloque: false }]);
    b.etat.bloque = true;
    const apres = lire();
    await tours();
    expect(b.enCours).toHaveLength(2);
    b.enCours[1]!.rendre();
    expect(await apres).toEqual([{ bloque: true }]);
  });

  it('deux questions différentes ne se partagent pas, et une écriture n’est jamais fondue dans une autre', async () => {
    const b = base();
    const reads = sharedReads(b.db);
    void reads.user.findMany({ where: { id: 'a' } });
    void reads.user.findMany({ where: { id: 'b' } });
    await tours();
    expect(b.enCours.map((lecture) => lecture.args)).toEqual([{ where: { id: 'a' } }, { where: { id: 'b' } }]);
    await Promise.all([reads.user.update({ id: 'a' }), reads.user.update({ id: 'a' })]);
    expect(b.update).toHaveBeenCalledTimes(2);
  });

  it('une lecture qui ne rend pas la main ne retient pas les autres au-delà de l’attente permise', async () => {
    jest.useFakeTimers();
    const b = base();
    const lire = () => sharedReads(b.db).user.findMany({});
    void lire();
    await jest.advanceTimersByTimeAsync(1);
    const suivante = lire();
    await jest.advanceTimersByTimeAsync(SHARED_READ_MAX_WAIT_MS - 1);
    expect(b.enCours).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(b.enCours).toHaveLength(2);
    b.enCours[1]!.rendre();
    expect(await suivante).toEqual([{ bloque: false }]);
  });

  it('un échec se dit à qui attendait cette lecture, à lui seul : les suivants relisent', async () => {
    const b = base();
    const lire = () => sharedReads(b.db).user.findMany({});
    const premiere = lire();
    await tours();
    const suivante = lire();
    b.enCours[0]!.echouer();
    await expect(premiere).rejects.toThrow('base injoignable');
    await tours();
    b.enCours[1]!.rendre();
    expect(await suivante).toEqual([{ bloque: false }]);
  });
});
