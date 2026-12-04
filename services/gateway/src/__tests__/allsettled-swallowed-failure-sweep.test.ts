/**
 * #20817 — le cliquet de l'idiome « `try/catch` autour d'un `allSettled` dont
 * l'issue est jetée ».
 *
 * Le quatrième critère de l'issue : « les autres `Promise.allSettled`
 * enveloppés d'un `try/catch` du paquet sont relevés — c'est un idiome, pas un
 * site isolé, et un balayage le dira ». Il en relève DEUX, et aucun des deux
 * n'est le défaut — ce qui ne les rend pas identiques, et c'est tout l'objet
 * des deux inventaires ci-dessous.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { mkdtempSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { sweepSwallowedSettledFailures } from './allsettled-swallowed-failure-sweep';

const SRC = join(__dirname, '..');

type DeclaredSite = {
  readonly file: string;
  readonly expression: string;
  readonly because: string;
};

/**
 * **DÉCIDÉ** : l'issue est jetée exprès, et l'échec a DÉJÀ son lecteur.
 *
 * Ces entrées affirment que le site est juste. Les distinguer de celles
 * d'en dessous n'est pas cosmétique : dans un inventaire UNIQUE on lira
 * toujours « décidé », et une dette y deviendrait une autorisation
 * (`services/gateway/CLAUDE.md` § « Il porte DEUX inventaires »).
 */
const DELIBERATELY_DISCARDED: readonly DeclaredSite[] = [
  {
    file: 'socketio/offlineParticipantQueue.ts',
    expression: 'Promise.allSettled(queued)',
    because:
      "Chaque promesse de `queued` porte son PROPRE `.catch` qui journalise (`Failed to enqueue offline event`) : l'échec a son lecteur avant d'arriver ici, et le tableau n'a plus rien à dire. Le `catch` englobant NOMME ce qu'il garde — `Failed to fetch participants for offline enqueue`, la lecture Prisma, qui elle rejette pour de bon.",
  },
];

/**
 * **PAS ENCORE INSTRUIT** : la forme est explicable, et ce qu'elle coûte n'est
 * pas tranché. Chaque entrée porte son issue.
 */
const MEASURED_NOT_INSTRUCTED: readonly DeclaredSite[] = [
  {
    file: 'socketio/handlers/MessageHandler.ts',
    expression:
      'Promise.allSettled( message.attachments.map((att) => this.attachmentService.dele…',
    because:
      "Le `try` est le corps du HANDLER, pas une garde posée sur cet appel, et l'intention best-effort est écrite au-dessus (« non-blocking on individual failures ») : une pièce jointe qui résiste ne doit pas retenir la suppression du message. Mais aucun des rejets n'est LU, donc une suppression d'octets qui échoue ne laisse AUCUNE trace — un orphelin de stockage sans observabilité. Suivi : #20822.",
  },
];

const key = (site: { file: string; expression: string }) => `${site.file} :: ${site.expression}`;

describe('#20817 — un `try/catch` autour d un `allSettled` à issue jetée est un no-op', () => {
  /**
   * LE cliquet. Un site NEUF de cette forme rougit chez celui qui l'écrit, et
   * la réparation est de LIRE les `PromiseSettledResult` — pas d'ajouter une
   * ligne d'inventaire sans raison écrite.
   */
  it('ne relève aucun site hors des deux inventaires déclarés', () => {
    const declared = new Set([...DELIBERATELY_DISCARDED, ...MEASURED_NOT_INSTRUCTED].map(key));

    expect(sweepSwallowedSettledFailures(SRC).map(key).filter((k) => !declared.has(k))).toEqual([]);
  });

  /**
   * Et les entrées déclarées EXISTENT encore. Sans ce sens, un site réparé
   * laisserait sa ligne derrière lui et l'inventaire dériverait en silence —
   * un compte est une affirmation (cycle 93).
   */
  it('ne garde aucune entrée déclarée que le dépôt ne porte plus', () => {
    const found = new Set(sweepSwallowedSettledFailures(SRC).map(key));

    expect([...DELIBERATELY_DISCARDED, ...MEASURED_NOT_INSTRUCTED].map(key).filter((k) => !found.has(k))).toEqual([]);
  });

  /**
   * **Une garde négative dont le balayage rend `[]` reste verte.** Les deux
   * témoins ci-dessus passeraient sur un balayage qui ne lit rien : il faut
   * donc prouver qu'il RECONNAÎT la forme qu'il refuse, et qu'il ne compte pas
   * celles qui lui ressemblent.
   */
  describe('le discriminant, prouvé sur fixtures', () => {
    const fixture = (name: string, body: string): string => {
      const dir = mkdtempSync(join(tmpdir(), 'allsettled-sweep-'));
      mkdirSync(join(dir, 'src'), { recursive: true });
      writeFileSync(join(dir, 'src', name), body, 'utf8');
      return join(dir, 'src');
    };

    /** La forme EXACTE du défaut de #20817, telle qu'`AuthHandler` la portait. */
    it('relève la forme du défaut', () => {
      const src = fixture('gate.ts', `
        export async function admit(socket: { join: (r: string) => Promise<void> }, id: string) {
          try {
            await Promise.allSettled([socket.join('user:' + id), socket.join('feed:' + id)]);
          } catch (error) {
            console.error('failed to join personal rooms', { id, error });
          }
        }
      `);

      expect(sweepSwallowedSettledFailures(src).map((s) => s.file)).toEqual(['gate.ts']);
    });

    it('ne compte pas un site qui LIT ses résultats', () => {
      const src = fixture('reader.ts', `
        export async function admit(jobs: Promise<void>[]) {
          try {
            const results = await Promise.allSettled(jobs);
            if (results.some((r) => r.status === 'rejected')) console.error('some failed');
          } catch (error) {
            console.error('the read itself fell', { error });
          }
        }
      `);

      expect(sweepSwallowedSettledFailures(src)).toEqual([]);
    });

    /** La forme HONNÊTE du best-effort : aucun `try`, donc aucune garde affirmée. */
    it('ne compte pas un `allSettled` hors de tout `try`', () => {
      const src = fixture('bare.ts', `
        export async function fan(jobs: Promise<void>[]) {
          await Promise.allSettled(jobs);
        }
      `);

      expect(sweepSwallowedSettledFailures(src)).toEqual([]);
    });

    /** Un `catch` VIDE n'affirme rien, donc ne trompe personne. */
    it('ne compte pas un `catch` vide', () => {
      const src = fixture('empty.ts', `
        export async function fan(jobs: Promise<void>[]) {
          try {
            await Promise.allSettled(jobs);
          } catch {}
        }
      `);

      expect(sweepSwallowedSettledFailures(src)).toEqual([]);
    });

    /**
     * Un `allSettled` dont le tableau est ÉTALÉ dans une autre expression a un
     * lecteur (`revokeShareLinkGuests` le fait), et l'appel n'est alors pas
     * l'expression entière de son instruction.
     */
    it('ne compte pas un résultat étalé dans une autre expression', () => {
      const src = fixture('spread.ts', `
        export async function fan(jobs: Promise<void>[]) {
          try {
            const all = [...(await Promise.allSettled(jobs))];
            return all.length;
          } catch (error) {
            console.error('fell', { error });
            return 0;
          }
        }
      `);

      expect(sweepSwallowedSettledFailures(src)).toEqual([]);
    });

    /**
     * ─── LES QUATRE FORMES QUE L'AUDIT ADVERSARIAL A MESURÉES ──────────────
     *
     * Trois faux NÉGATIFS, tous de la même cause : un en-tête d'instruction
     * sur la MÊME ligne désarmait `resultIsDiscarded`, qui remonte à la
     * frontière `;{}\n`. Ce sont pourtant exactement le défaut — issue jetée,
     * `catch` qui affirme. **Aucun site de cette forme n'existait dans le
     * paquet** : la faille était dans la GARANTIE, pas dans l'inventaire, et
     * c'est le trou qu'un cliquet vert ne signale jamais.
     */
    it('relève la forme du défaut sous un `if` sur la même ligne', () => {
      const src = fixture('guarded.ts', `
        export async function fan(x: boolean, jobs: Promise<void>[]) {
          try {
            if (x) await Promise.allSettled(jobs);
          } catch (error) {
            console.error('swallowed', { error });
          }
        }
      `);

      expect(sweepSwallowedSettledFailures(src).map((s) => s.file)).toEqual(['guarded.ts']);
    });

    it('relève la forme du défaut sous un `else`', () => {
      const src = fixture('elsed.ts', `
        export async function fan(x: boolean, jobs: Promise<void>[]) {
          try {
            if (x) { console.log('nope'); } else await Promise.allSettled(jobs);
          } catch (error) {
            console.error('swallowed', { error });
          }
        }
      `);

      expect(sweepSwallowedSettledFailures(src).map((s) => s.file)).toEqual(['elsed.ts']);
    });

    it('relève la forme du défaut sous une boucle `for`', () => {
      const src = fixture('looped.ts', `
        export async function fan(groups: Promise<void>[][]) {
          try {
            for (const g of groups) await Promise.allSettled(g);
          } catch (error) {
            console.error('swallowed', { error });
          }
        }
      `);

      expect(sweepSwallowedSettledFailures(src).map((s) => s.file)).toEqual(['looped.ts']);
    });

    /**
     * Le faux POSITIF, et c'était le plus coûteux des deux sens : un
     * `allSettled` en position d'ARGUMENT sur sa propre ligne passait pour une
     * instruction, alors que son résultat est LU. Le cliquet interdisant
     * d'inventorier sans raison écrite, son auteur n'aurait eu AUCUNE
     * réparation correcte à sa disposition.
     */
    it('ne compte pas un `allSettled` en position d argument multi-ligne', () => {
      const src = fixture('argument.ts', `
        export async function fan(a: Promise<void>, b: Promise<void>) {
          try {
            const results = await Promise.all([
              Promise.allSettled([a]),
              Promise.allSettled([b]),
            ]);
            return results.length;
          } catch (error) {
            console.error('the read itself fell', { error });
            return 0;
          }
        }
      `);

      expect(sweepSwallowedSettledFailures(src)).toEqual([]);
    });

    /**
     * Un commentaire qui CITE la forme fautive pour l'expliquer n'en est pas
     * une — c'est le rôle d'un doc-comment, et `offlineParticipantQueue` en
     * porte un. Le balayage détecte sur la source DÉPOUILLÉE.
     */
    it('ne compte pas la forme CITÉE dans un commentaire', () => {
      const src = fixture('prose.ts', `
        /**
         * Ne jamais écrire \`try { await Promise.allSettled(x) } catch (e) { log(e) }\` :
         * \`allSettled\` ne rejette pas.
         */
        export const RULE = 'read the results';
      `);

      expect(sweepSwallowedSettledFailures(src)).toEqual([]);
    });
  });
});
