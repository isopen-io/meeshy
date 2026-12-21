/**
 * #23880 — LA FILE PAR CLÉ, éprouvée sur les quatre propriétés dont ses quatre
 * copies avaient besoin.
 *
 * Les deux premières sont le contrat ; la troisième est celle qui manquait à
 * une file naïve (un rejet pose un maillon rejeté, et tout ce qui suit échoue
 * sans avoir tourné) ; la quatrième est ce qui la garde bornée, et elle se
 * prouve sur l'IDENTITÉ du maillon, pas sur sa présence.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { SerialQueue } from '../serial-queue';

/** Une tâche qu'on relâche à la main, pour forcer l'ordre inverse de l'arrivée. */
function deferred() {
  let release: () => void = () => undefined;
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

describe('SerialQueue', () => {
  it("exécute les tâches d'une même clé dans l'ordre où elles ont été enfilées", async () => {
    const queue = new SerialQueue();
    const order: string[] = [];
    const slow = deferred();

    // La PREMIÈRE est la plus lente : sans file, la seconde finirait d'abord,
    // et c'est exactement l'inversion que #23880 mesure sur les verbes.
    const first = queue.inOrder('socket', async () => {
      await slow.promise;
      order.push('first');
    });
    const second = queue.inOrder('socket', async () => {
      order.push('second');
    });

    await settle();
    expect(order).toEqual([]);

    slow.release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first', 'second']);
  });

  it("deux clés ne s'attendent pas", async () => {
    const queue = new SerialQueue();
    const held = deferred();
    const done: string[] = [];

    const blocked = queue.inOrder('a', async () => {
      await held.promise;
      done.push('a');
    });
    await queue.inOrder('b', async () => {
      done.push('b');
    });

    // `b` a fini pendant que `a` est encore retenue : une file globale aurait
    // fait de la tâche lente le frein de l'autre clé.
    expect(done).toEqual(['b']);

    held.release();
    await blocked;
  });

  it("un rejet n'empoisonne pas la file, et l'appelant reçoit SON échec", async () => {
    const queue = new SerialQueue();
    const ran: string[] = [];

    const failed = queue.inOrder('socket', async () => {
      ran.push('qui lève');
      throw new Error('boom');
    });
    const after = queue.inOrder('socket', async () => {
      ran.push('la suivante');
    });

    // Les deux moitiés, et aucune ne subsume l'autre : la file avance (sinon la
    // seconde échouerait sans avoir tourné) ET l'échec reste observable par
    // celui qui l'a enfilé (sinon une erreur disparaîtrait en silence).
    await expect(failed).rejects.toThrow('boom');
    await expect(after).resolves.toBeUndefined();
    expect(ran).toEqual(['qui lève', 'la suivante']);
  });

  it("la carte se vide d'elle-même sans oublier une tâche plus récente", async () => {
    const queue = new SerialQueue();
    const first = deferred();
    const second = deferred();
    const order: string[] = [];

    const ran1 = queue.inOrder('socket', async () => {
      await first.promise;
      order.push('first');
    });
    const ran2 = queue.inOrder('socket', async () => {
      await second.promise;
      order.push('second');
    });
    expect(queue.pendingKeys()).toEqual(['socket']);

    // La PREMIÈRE se termine pendant que la deuxième est encore en vol : c'est
    // l'instant exact où un retrait inconditionnel effacerait l'entrée que la
    // deuxième avait déjà réécrite.
    first.release();
    await ran1;
    await settle();

    // La TROISIÈME arrive après ce retrait. Si l'entrée a disparu, elle ne voit
    // aucun prédécesseur et double la deuxième — c'est la seule conséquence
    // OBSERVABLE de l'identité du maillon, et un témoin qui se contenterait de
    // lire la carte vide à la fin ne la verrait pas (mesuré : il reste VERT
    // sous un `delete` inconditionnel).
    const ran3 = queue.inOrder('socket', async () => {
      order.push('third');
    });

    second.release();
    await Promise.all([ran2, ran3]);
    await settle();

    expect(order).toEqual(['first', 'second', 'third']);
    expect(queue.pendingKeys()).toEqual([]);
  });
});
