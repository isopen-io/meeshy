/**
 * LE CLIQUET DES DÉPENDANCES DE LIMITEUR SOCKET (#22161).
 *
 * ## Deux prémisses fausses, et c'est la seconde qui a coûté le plus
 *
 * **#22161** annonçait onze suites réénumérant la surface de
 * `SocketRateLimiter` dans un objet de dépendances, et prescrivait leur
 * conversion à `limiterInstanceDouble`. **Faux** : onze des douze doublent un
 * port STRUCTUREL que la production déclare
 * (`Pick<SocketRateLimiter, 'checkLimit'>`, `CaptureRateLimiter`), contre
 * lequel `{ checkLimit }` est COMPLET. Les convertir aurait élargi onze doubles
 * au-delà de ce que leur production peut toucher, et rendu INERTES leurs
 * témoins de refus, qui pilotent `checkLimit`.
 *
 * **La première rédaction de ce cliquet** en a déduit la règle inverse — « aucun
 * champ ne déclare la surface complète » — et a narrowé les trois sites qui la
 * déclaraient. **Faux aussi, et dans le sens qui ouvre une porte :**
 *
 * `SocketRateLimiter` porte quatre membres PRIVÉS, donc son type est NOMINAL :
 * aucun littéral ne le satisfait, même complet sur les sept méthodes publiques
 * (`TS2739`). Le narrowing a échangé cette interdiction contre un
 * `Pick<…,'spend'>` STRUCTUREL, qu'un limiteur MUET d'une seule méthode habite
 * sans aucun cast — donc sans rien à refuser pour la seconde moitié de ce
 * cliquet, qui existe pour attraper ce cast.
 *
 * > **Un port étroit n'est pas toujours plus fort qu'une surface large**, et une
 * > règle qui prescrit une FORME finit par interdire mieux que ce qu'elle
 * > prescrit. La question n'est pas « ce champ déclare-t-il plus que ce qu'il
 * > emploie ? » mais **« qu'est-ce que ce type INTERDIT, et à qui ? »**.
 *
 * ## Les trois règles, et ce que chacune garde seule
 *
 * | règle | ce qu'elle refuse | pourquoi les autres ne la couvrent pas |
 * |---|---|---|
 * | **1 · le gel des NOMINAUX** | affaiblir un site nominal en port structurel | c'est le défaut que la première rédaction a commis ; rien d'autre ne le voit, le narrowing compilant parfaitement |
 * | **2 · aucun `indécidable`** | les sept formes d'élargissement que le balayage ne sait pas résoudre (`& {…}`, `interface … extends`, union, intersection, alias ambigu, `Pick` à `keyof`) | sans elle, un `indécidable` silencieux est indistinguable d'un vert pour la règle 1 |
 * | **3 · un double non TYPÉ vient d'un helper dérivé** | un littéral de limiteur dont un cast — du champ, ou de l'objet de deps ENTIER — annule la vérification | le cast est le seul moyen de contourner la règle 1, et le cas DOMINANT de ces suites le pose six lignes plus bas que le champ |
 *
 * ## Les deux régimes coexistent PAR DÉCISION
 *
 * Le dépôt porte les deux, et ce cliquet ne les arbitre pas — il gèle lequel
 * s'applique où :
 *
 * - **NOMINAL** (la classe) sur `checkSocketRateLimit` et ses deux relais de
 *   passage : ils ne pilotent aucun refus, donc exiger la vraie instance ne
 *   coûte rien et interdit tout double écrit à la main ;
 * - **STRUCTUREL** (`Pick<…,'checkLimit'>`, `CaptureRateLimiter`) sur les dix
 *   surfaces d'appel et la capture : leurs suites PILOTENT le refus
 *   (`mockResolvedValueOnce(false)`), ce que la classe nominale interdirait.
 *
 * ## La borne de non-vacuité passe AVANT les règles
 *
 * Une garde négative dont le balayage rend `[]` reste verte, et pour la pire des
 * raisons.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { resolve as resolvePath } from 'node:path';

import {
  balayerPortsDeDependance,
  classerType,
  collecterAliasDePort,
  doublesNonTypés,
  membresDuCorps,
  portsIndecidables,
  portsNominaux,
} from '../helpers/socket-limiter-dependency-port-sweep';

const RACINE = resolvePath(__dirname, '../..');

/**
 * LES SITES NOMINAUX, GELÉS. Chacun déclare `SocketRateLimiter` et doit le
 * garder : son type est nominal, donc il EXIGE la vraie instance.
 *
 * Quand une entrée DISPARAÎT, quelqu'un vient de narrower un de ces sites — et
 * d'ouvrir le limiteur muet. La réparation est de rendre le type, pas de
 * retirer la ligne. Une entrée ne s'ajoute que pour un site qui n'a aucun refus
 * à piloter.
 */
const NOMINAUX_GELES: readonly { readonly fichier: string; readonly raison: string }[] = [
  {
    fichier: 'utils/socket-rate-limiter.ts',
    raison: "le paramètre de checkSocketRateLimit : il PASSE le limiteur et ne pilote aucun refus",
  },
  {
    fichier: 'socketio/call-media-toggle.ts',
    raison: 'relais de passage vers checkSocketRateLimit',
  },
  {
    fichier: 'socketio/call-client-reports.ts',
    raison: 'relais de passage vers checkSocketRateLimit, cinq gestionnaires',
  },
  {
    fichier: 'socketio/call-event-deps.ts',
    raison: "relais de passage vers checkSocketRateLimit, pour les modules d'événements sortis de CallEventsHandler",
  },
];

describe('#22161 — ce que le type d’une dépendance de limiteur INTERDIT, et à qui', () => {
  it('le balayage VOIT les dépendances du dépôt — sans quoi les règles ne disent rien', () => {
    const sites = balayerPortsDeDependance(RACINE);
    expect(sites.length).toBeGreaterThanOrEqual(10);
    expect(sites.map((s) => s.fichier)).toContain('socketio/call-recording-events.ts');
  });

  it('il DISTINGUE le nominal du structurel, et publie `indécidable` sur tout élargissement', () => {
    const alias = collecterAliasDePort([
      resolvePath(RACINE, 'services/messaging/contentCaptureNotices.ts'),
      resolvePath(RACINE, 'socketio/utils/reaction-budget.ts'),
    ]);

    expect(classerType('SocketRateLimiter', alias)).toEqual({ verdict: 'nominal' });
    expect(classerType('ReturnType<typeof getSocketRateLimiter>', alias)).toEqual({ verdict: 'nominal' });
    expect(classerType('InstanceType<typeof SocketRateLimiter>', alias)).toEqual({ verdict: 'nominal' });

    expect(classerType("Pick<SocketRateLimiter, 'checkLimit'>", alias)).toEqual({
      verdict: 'structurel',
      methodes: ['checkLimit'],
    });
    // #23402 (2026-12-11) — `CaptureRateLimiter` a gagné `spend` + `giveBack` :
    // la DÉCLARATION de capture est débitée au-dessus de sa garde de
    // déduplication, donc son jeton se rend. Le RÉGIME ne change pas — c'est ce
    // que ce cliquet gèle — et le port reste un type NOMMÉ : une intersection
    // sortirait `indécidable`, et un `Partial<…>` désactiverait le rendu en
    // silence. Seule la liste de méthodes bouge, avec le lot qui la fait bouger.
    expect(classerType('CaptureRateLimiter', alias)).toEqual({
      verdict: 'structurel',
      methodes: ['checkLimit', 'spend', 'giveBack'],
    });
    expect(classerType('ReactionBudgetLimiter', alias)).toEqual({
      verdict: 'structurel',
      methodes: ['spend', 'giveBack'],
    });

    // Les élargissements : AUCUN ne doit sortir `structurel`, qui CERTIFIE.
    // Le premier était certifié `étroit ["spend"]` par la rédaction d'avant —
    // elle extrayait les littéraux et ignorait le `keyof` à côté.
    expect(classerType("Pick<SocketRateLimiter, 'spend' | keyof SocketRateLimiter>", alias).verdict).toBe('indécidable');
    expect(classerType('Pick<SocketRateLimiter, keyof SocketRateLimiter>', alias).verdict).toBe('indécidable');
    expect(classerType('UnPortQueRienNeDeclare', alias).verdict).toBe('indécidable');
  });

  it('un alias dont le corps EXPOSE la classe n’est jamais `structurel`', () => {
    // `{ readonly inner: SocketRateLimiter }` est un port d'UN membre qui donne
    // la classe entière derrière `.inner` — motif déjà présent dans le dépôt.
    const alias = new Map<string, string | null>([['GateRateLimiter', '{ readonly inner: SocketRateLimiter }']]);
    expect(classerType('GateRateLimiter', alias).verdict).toBe('indécidable');
  });

  it('un nom d’alias vu DEUX FOIS avec des corps différents est AMBIGU, donc indécidable', () => {
    // Sans cela, le verdict dépendait de l'ordre de `readdirSync` : deux
    // machines, deux verdicts sur le même contenu.
    const alias = new Map<string, string | null>([['SharedRateLimiter', null]]);
    expect(classerType('SharedRateLimiter', alias).verdict).toBe('indécidable');
  });

  it('les membres d’un corps de type se lisent au PREMIER niveau d’accolade', () => {
    expect(
      membresDuCorps('{ spend(key: string, config: { a: number }): Promise<RateLimitSpend>; readonly destroy(): void; }')
    ).toEqual(['spend', 'destroy']);
  });

  it('RÈGLE 1 — les sites NOMINAUX gelés le restent', () => {
    const nominaux = portsNominaux(RACINE).map((s) => s.fichier);
    for (const gele of NOMINAUX_GELES) {
      expect(nominaux).toContain(gele.fichier);
      expect(gele.raison.length).toBeGreaterThan(20);
    }
  });

  it('RÈGLE 2 — aucune dépendance de limiteur n’est indécidable', () => {
    expect(portsIndecidables(RACINE).map((s) => `${s.fichier}:${s.ligne} ${s.champ}: ${s.type}`)).toEqual([]);
  });

  it('RÈGLE 3 — un double de limiteur dont un cast annule le type vient d’un helper DÉRIVÉ', () => {
    const nonDerivés = doublesNonTypés(RACINE)
      .filter((s) => !s.derivé)
      .map((s) => `${s.fichier}:${s.ligne} (${s.raison})`);
    expect(nonDerivés).toEqual([]);
  });
});
