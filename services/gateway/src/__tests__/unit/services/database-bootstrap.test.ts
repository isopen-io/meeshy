/**
 * #6581 — la SÉQUENCE de boot de la base, exécutée.
 *
 * La question que ce fichier pose n'est pas « la méthode fait-elle son
 * travail ? » mais « est-elle APPELÉE, et du bon côté de la porte ? ».
 * `shouldInitialize()` ne s'ouvre que sur une base VIDE : tout invariant placé
 * derrière elle est du code MORT sur une base de production — `/posts/nearby`
 * l'a payé d'un 500 le 2026-08-25, et la vérification d'e-mail des comptes
 * semés le rejouait au premier jet de ce lot.
 *
 * Les doubles ici n'implémentent rien : ils ENREGISTRENT l'ordre des appels.
 * C'est la seule façon d'observer une séquence sans lire son texte source.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { bootstrapDatabase, openDatabase, type DatabaseBootstrapSteps } from '../../../services/database-bootstrap';

const STEP_NAMES = [
  'ensurePostGeoIndex',
  'ensureFriendRequestIndexes',
  'ensureContactDeltaIndex',
  'ensureAccountLookupIndexes',
  'ensureMessageDedupIndexes',
  'initializeDatabase',
  'ensureSeedAccountsVerified',
  'ensureWorldConversation',
] as const;

function makeSteps(shouldInitialize: boolean) {
  const order: string[] = [];
  const step = (name: string) => jest.fn(async () => { order.push(name); });
  const steps = {
    ...Object.fromEntries(STEP_NAMES.map((name) => [name, step(name)])),
    shouldInitialize: jest.fn(async () => { order.push('shouldInitialize'); return shouldInitialize; }),
  } as unknown as DatabaseBootstrapSteps;
  return { steps, order };
}

describe('bootstrapDatabase — ce qui vit hors de la porte du seed (#6581)', () => {
  it('vérifie les comptes semés même quand la porte est FERMÉE — c’est le cas d’une base de production saine', async () => {
    const { steps, order } = makeSteps(false);

    await bootstrapDatabase(steps);

    expect(order).toContain('ensureSeedAccountsVerified');
    expect(order).not.toContain('initializeDatabase');
  });

  it('les invariants de schéma passent AVANT la porte — une base peuplée les reçoit aussi', async () => {
    const { steps, order } = makeSteps(false);

    await bootstrapDatabase(steps);

    // Tous les invariants de SCHÉMA, puis la porte. L'assertion porte sur la
    // tranche ENTIÈRE qui précède `shouldInitialize` : un invariant ajouté
    // derrière la porte par distraction se verrait ici, pas seulement le
    // quatrième de la liste.
    expect(order.slice(0, order.indexOf('shouldInitialize') + 1)).toEqual([
      'ensurePostGeoIndex',
      'ensureFriendRequestIndexes',
      'ensureContactDeltaIndex',
      'ensureAccountLookupIndexes',
      'ensureMessageDedupIndexes',
      'shouldInitialize',
    ]);
  });

  /**
   * #18621 — l'index unique PARTIEL `(conversationId, clientMessageId)` est la
   * SEULE chose qui ferme la fenêtre de concurrence du dedup d'envoi. Il était
   * posé à la main par une migration qu'aucun déploiement ne joue, et il a déjà
   * manqué DEUX MOIS en production sans que rien ne le détecte.
   *
   * Sa place est du même côté de la porte que ses trois voisins, et pour la
   * raison que ce fichier existe : un invariant derrière `shouldInitialize()`
   * ne s'applique JAMAIS à une base peuplée — c'est-à-dire exactement à celle
   * qui porte les messages qu'il doit protéger.
   */
  it('pose l’index de dedup d’envoi AVANT la porte — une base peuplée est celle qui en a besoin (#18621)', async () => {
    const { steps, order } = makeSteps(false);

    await bootstrapDatabase(steps);

    expect(order.indexOf('ensureMessageDedupIndexes')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('ensureMessageDedupIndexes')).toBeLessThan(order.indexOf('shouldInitialize'));
  });

  it('vérifie les comptes semés APRÈS l’ensemencement — la base fraîche passe par le même site que la base héritée', async () => {
    const { steps, order } = makeSteps(true);

    await bootstrapDatabase(steps);

    expect(order.indexOf('ensureSeedAccountsVerified')).toBeGreaterThan(order.indexOf('initializeDatabase'));
  });

  it('propage l’échec d’un invariant — un boot ne continue pas sur un index manquant en silence', async () => {
    const { steps } = makeSteps(false);
    (steps.ensurePostGeoIndex as jest.Mock<any>).mockRejectedValue(new Error('not authorized on meeshy'));

    await expect(bootstrapDatabase(steps)).rejects.toThrow('not authorized on meeshy');
  });

  it('sème World Wide même quand la porte est FERMÉE — la production existe déjà et ne l’a pas (#10000)', async () => {
    const { steps, order } = makeSteps(false);

    await bootstrapDatabase(steps);

    expect(order).toContain('ensureWorldConversation');
  });

  it('sème World Wide APRÈS les comptes — son créateur et ses administrateurs doivent exister (#10000)', async () => {
    const { steps, order } = makeSteps(true);

    await bootstrapDatabase(steps);

    expect(order.indexOf('ensureWorldConversation')).toBeGreaterThan(order.indexOf('initializeDatabase'));
    expect(order.indexOf('ensureWorldConversation')).toBeGreaterThan(order.indexOf('ensureSeedAccountsVerified'));
  });
});

/**
 * #26452 — la séquence s'arrêtait à la première levée. Prouvé sur une MongoDB
 * réelle : un conflit de nom sur l'index du carnet d'adresses suffisait à ne
 * jamais poser l'index unique du dédoublonnage d'envoi, deux lignes plus bas.
 */
describe('bootstrapDatabase — une étape en échec n’emporte pas les autres (#26452)', () => {
  const failing = (shouldInitialize: boolean, ...names: ReadonlyArray<keyof DatabaseBootstrapSteps>) => {
    const { steps, order } = makeSteps(shouldInitialize);
    names.forEach((name) => (steps[name] as jest.Mock<any>).mockRejectedValue(new Error(`${name} refusé`)));
    return { steps, order };
  };

  it('pose l’index du dédoublonnage d’envoi quand celui du carnet échoue', async () => {
    const { steps, order } = failing(false, 'ensureContactDeltaIndex');

    await expect(bootstrapDatabase(steps)).rejects.toThrow();

    expect(order).toEqual([
      'ensurePostGeoIndex',
      'ensureFriendRequestIndexes',
      'ensureAccountLookupIndexes',
      'ensureMessageDedupIndexes',
      'shouldInitialize',
      'ensureSeedAccountsVerified',
      'ensureWorldConversation',
    ]);
  });

  it('nomme CHAQUE étape en échec, pas la première seulement', async () => {
    const { steps } = failing(false, 'ensurePostGeoIndex', 'ensureMessageDedupIndexes');

    await expect(bootstrapDatabase(steps)).rejects.toThrow(
      /ensurePostGeoIndex.*ensurePostGeoIndex refusé.*ensureMessageDedupIndexes.*ensureMessageDedupIndexes refusé/s,
    );
  });

  it('n’ensemence pas une base dont l’état n’a pas pu être lu', async () => {
    const { steps, order } = failing(true, 'shouldInitialize');

    await expect(bootstrapDatabase(steps)).rejects.toThrow('shouldInitialize refusé');

    expect(order).not.toContain('initializeDatabase');
  });
});

describe('openDatabase — ce que le démarrage fait d’un échec (#26452)', () => {
  const recorder = () => {
    const lines: Array<{ level: string; text: string }> = [];
    const write = (level: string) => (message: string, error?: unknown) =>
      void lines.push({ level, text: `${message} ${error instanceof Error ? error.message : ''}` });
    return { lines, logger: { info: write('info'), error: write('error') } };
  };
  const down = async () => { throw new Error('Server selection timeout'); };
  const up = async () => undefined;

  it('en production, une base injoignable empêche le démarrage — le conteneur redémarre et réessaie', async () => {
    const { steps, order } = makeSteps(false);

    await expect(openDatabase({ probe: down, steps, logger: recorder().logger, required: true }))
      .rejects.toThrow('Server selection timeout');

    expect(order).toEqual([]);
  });

  it('en développement, la passerelle continue sans base et le dit', async () => {
    const { steps, order } = makeSteps(false);
    const { lines, logger } = recorder();

    await openDatabase({ probe: down, steps, logger, required: false });

    expect(order).toEqual([]);
    expect(lines.filter(({ level }) => level === 'error').map(({ text }) => text).join('\n')).toContain('Server selection timeout');
  });

  it('un index manquant ne coupe pas le service, et n’est jamais annoncé comme une base injoignable', async () => {
    const { steps } = makeSteps(false);
    (steps.ensureContactDeltaIndex as jest.Mock<any>).mockRejectedValue(new Error('IndexOptionsConflict'));
    const { lines, logger } = recorder();

    await openDatabase({ probe: up, steps, logger, required: true });

    const errors = lines.filter(({ level }) => level === 'error').map(({ text }) => text).join('\n');
    expect(errors).toContain('ensureContactDeltaIndex');
    expect(errors).toContain('IndexOptionsConflict');
    expect(errors).not.toMatch(/injoignable|connection failed/i);
  });
});
