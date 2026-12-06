/**
 * LE CLIQUET DES PORTS DE DÉPENDANCE DU LIMITEUR SOCKET (#22161).
 *
 * ## Pourquoi ce cliquet existe, et pourquoi il ne convertit AUCUN double
 *
 * #22161 annonçait onze suites réénumérant la surface du limiteur dans un objet
 * de dépendances, et prescrivait leur conversion à `limiterInstanceDouble`.
 * **La prémisse est mesurée fausse** : onze des douze doublent un PORT ÉTROIT
 * que la production déclare (`Pick<SocketRateLimiter, 'checkLimit'>`,
 * `CaptureRateLimiter`), contre lequel `{ checkLimit }` est COMPLET — et aucun
 * ne porte de cast, donc `tsc` le prouve déjà.
 *
 * Les convertir aurait élargi onze doubles au-delà de ce que leur chemin de
 * production peut toucher, ce que #22029 interdit par ailleurs : « un double
 * complet n'est pas neutre : il REMPLACE ce que la suite observait ».
 *
 * > **Un double se juge contre le TYPE que la production déclare, jamais contre
 * > la classe qui l'implémente.** L'issue a cherché la perte dans les doubles ;
 * > elle est dans la DÉCLARATION, et un port étroit la rend non compilable.
 *
 * ## Les deux moitiés, dont aucune ne subsume l'autre
 *
 * 1. **Aucun champ de dépendance n'est déclaré plus large que ce qu'il
 *    emploie.** Tant que le port nomme ses méthodes, un double incomplet ne
 *    compile pas. Trois champs déclaraient la surface ENTIÈRE sans employer
 *    qu'une méthode — `checkSocketRateLimit` (qui n'appelle que `spend`) et ses
 *    deux relais de passage — et ils sont narrowés par ce lot : l'inventaire est
 *    **VIDE**, et c'est un état à défendre.
 * 2. **Aucun cast sur un champ de limiteur.** C'est la seule façon de faire
 *    passer un double partiel contre un port qui le refuse, et les suites
 *    d'appel en posent déjà librement sur leurs autres dépendances
 *    (`io: {} as never`). Zéro aujourd'hui : **ce témoin garde une PORTE, pas
 *    un bug** — il obligera la prochaine personne qui pose ce cast à voir ce
 *    qu'elle ouvre (doctrine du cycle 84).
 *
 * ## La borne de non-vacuité passe AVANT les règles
 *
 * Une garde négative dont le balayage rend `[]` reste verte, et pour la pire des
 * raisons. Les deux premiers témoins prouvent donc que le balayage VOIT les
 * ports du dépôt et sait les DISTINGUER — sans quoi les deux règles ne diraient
 * rien.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { resolve as resolvePath } from 'node:path';

import {
  balayerPortsDeDependance,
  castsSurUnChampDeLimiteur,
  classerType,
  collecterAliasDePort,
  membresDuCorps,
  portsSurLaSurfaceComplete,
} from '../helpers/socket-limiter-dependency-port-sweep';

const RACINE = resolvePath(__dirname, '../..');

/**
 * Les ports déclarés sur la surface COMPLÈTE, avec la raison écrite de chacun.
 *
 * **Il doit rester VIDE.** Quand ce cliquet tombe avec une entrée en trop, la
 * réparation est de NOMMER le port (`Pick<SocketRateLimiter, …>` sur ce que le
 * site emploie), jamais d'ajouter une ligne ici : un champ déclaré complet rend
 * tout double partiel compilable, et c'est exactement le piège que #22161
 * cherchait ailleurs. Une entrée ne se gèle que si une raison ÉCRITE justifie
 * qu'un site ait besoin des sept méthodes.
 */
const PORTS_COMPLETS_GELES: readonly { readonly fichier: string; readonly raison: string }[] = [];

describe('#22161 — un port de dépendance du limiteur nomme ce qu’il emploie, et aucun cast ne le contourne', () => {
  it('le balayage VOIT les ports du dépôt — sans quoi les règles ci-dessous ne disent rien', () => {
    const sites = balayerPortsDeDependance(RACINE);
    expect(sites.length).toBeGreaterThanOrEqual(10);
    expect(sites.map((s) => s.fichier)).toContain('socketio/call-recording-events.ts');
  });

  it('il DISTINGUE un port étroit d’une surface complète, et publie ce qu’il ne sait pas classer', () => {
    const alias = collecterAliasDePort([
      resolvePath(RACINE, 'services/messaging/contentCaptureNotices.ts'),
      resolvePath(RACINE, 'socketio/utils/reaction-budget.ts'),
    ]);

    expect(classerType("Pick<SocketRateLimiter, 'checkLimit'>", alias)).toEqual({
      verdict: 'étroit',
      methodes: ['checkLimit'],
    });
    expect(classerType('SocketRateLimiter', alias)).toEqual({ verdict: 'complet' });
    expect(classerType('ReturnType<typeof getSocketRateLimiter>', alias)).toEqual({ verdict: 'complet' });
    expect(classerType('CaptureRateLimiter', alias)).toEqual({ verdict: 'étroit', methodes: ['checkLimit'] });
    expect(classerType('ReactionBudgetLimiter', alias)).toEqual({
      verdict: 'étroit',
      methodes: ['spend', 'giveBack'],
    });
    // Un type que l'arbre ne déclare pas n'est JAMAIS rendu `complet` : deviner
    // y fabriquerait un verdict, et un faux `étroit` serait pire encore.
    expect(classerType('UnPortQueRienNeDeclare', alias)).toEqual({ verdict: 'indécidable' });
  });

  it('les membres d’un corps de type se lisent au PREMIER niveau d’accolade', () => {
    expect(
      membresDuCorps('{ spend(key: string, config: { a: number }): Promise<RateLimitSpend>; readonly destroy(): void; }')
    ).toEqual(['spend', 'destroy']);
  });

  it('AUCUN champ de dépendance ne déclare la surface complète du limiteur', () => {
    const complets = portsSurLaSurfaceComplete(RACINE);
    const horsInventaire = complets
      .filter((s) => !PORTS_COMPLETS_GELES.some((gele) => gele.fichier === s.fichier))
      .map((s) => `${s.fichier}:${s.ligne} ${s.champ}: ${s.type}`);
    expect(horsInventaire).toEqual([]);
    // L'inventaire est VIDE et doit le rester : une entrée qui n'a plus de site
    // est une ligne morte, et une ligne morte se relit comme une autorisation.
    expect(PORTS_COMPLETS_GELES.filter((g) => !complets.some((s) => s.fichier === g.fichier))).toEqual([]);
  });

  it('AUCUN cast ne contourne un port de limiteur', () => {
    expect(castsSurUnChampDeLimiteur(RACINE)).toEqual([]);
  });
});
