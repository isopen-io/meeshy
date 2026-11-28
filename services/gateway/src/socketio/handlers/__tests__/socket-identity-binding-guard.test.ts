/**
 * #20826 — **la loi d'identité est posée AVANT toute jonction, sur CHAQUE site
 * qui inscrit une identité**, et la liste de ces sites se DÉRIVE du fichier.
 *
 * ─── CE QUE CE BALAYAGE A DÛ CORRIGER ──────────────────────────────────────
 *
 * Son premier jet relevait les méthodes nommées `_authenticate…` et cherchait
 * la loi par sous-chaîne. L'audit adversarial du lot l'a cassé de TROIS
 * façons, toutes mesurées par mutation :
 *
 * 1. **la loi en COMMENTAIRE certifiait** — recherche par sous-chaîne,
 *    commentaires inclus. C'est la leçon de #20808 rejouée : un balayage de
 *    sous-chaîne ne mesure pas « ce site applique la loi » mais « ce mot
 *    apparaît » ;
 * 2. **le découpage des corps attribuait la loi d'une AUTRE méthode** — il
 *    tranchait de la déclaration à la déclaration SUIVANTE du même motif,
 *    sinon la fin du fichier, jamais à l'accolade fermante. Le « corps » de la
 *    porte invitée contenait donc tout le reste de la classe ;
 * 3. **la liste des verbes de jonction était tenue à la MAIN** — donc en
 *    retard par construction, et le dépôt extrait justement ses jonctions en
 *    modules (`admitPersonalRooms` l'a été à #20817). Une porte joignant par
 *    un verbe hors liste rendait le témoin d'ORDRE vide, pour TOUTES les
 *    portes.
 *
 * ─── LA PROPRIÉTÉ QU'IL GARDE MAINTENANT ───────────────────────────────────
 *
 * Les sites sont **ceux qui appellent `_registerUser`** — « qui inscrit une
 * identité ? », la propriété qui compte — et non ceux qui portent un nom
 * convenu. Les deux coïncidaient par accident ; un futur `_registerUser`
 * appelé d'un `StatusHandler` ou d'un relais d'admin échappait au cliquet tout
 * en étant exactement le défaut.
 *
 * La jonction se reconnaît à un MOTIF (`socket.join`, ou un verbe
 * `join…`/`admit…` en tête d'appel), pas à un lexique. Et tout se mesure sur
 * la source DÉPOUILLÉE de ses commentaires et de ses chaînes.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

import { blankOutNonCode } from '../../../__tests__/detached-promise-catch-sweep';

const RAW = readFileSync(join(__dirname, '..', 'AuthHandler.ts'), 'utf8');
/** Commentaires et chaînes neutralisés, INDICES préservés. */
const CODE = blankOutNonCode(RAW);

const LAW = 'admitSocketIdentity(';
const REGISTER = '_registerUser(';

/**
 * La jonction, par MOTIF : `socket.join(`, ou un appel dont le verbe commence
 * par `join`/`admit` suivi d'une majuscule (`joinUserConversations`,
 * `joinE2EEDeviceRoom`, `admitPersonalRooms`, et tout verbe futur de la même
 * forme). La loi elle-même correspond au motif `admit…` : elle est exclue, sans
 * quoi elle serait sa propre borne.
 */
const JOIN_CALL = /\b(?:socket\.join|(?:join|admit)[A-Z]\w*)\s*\(/g;

const firstJoinAt = (body: string): number => {
  for (const match of body.matchAll(JOIN_CALL)) {
    if (match[0].startsWith('admitSocketIdentity')) continue;
    return match.index ?? -1;
  }
  return -1;
};

/** L'index de l'accolade fermante appariée à celle de `open`, ou -1. */
const matchBrace = (code: string, open: number): number => {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
};

/**
 * Les corps de méthode du fichier, découpés à l'accolade APPARIÉE — jamais à
 * la déclaration suivante.
 */
const methodBodies = (): readonly { readonly name: string; readonly body: string }[] =>
  [...CODE.matchAll(/^\s{2}(?:private|public|protected)?\s*(?:async\s+)?(\w+)\s*\(/gm)].flatMap((match) => {
    const open = CODE.indexOf('{', (match.index ?? 0) + match[0].length - 1);
    const close = open < 0 ? -1 : matchBrace(CODE, open);
    return close < 0 ? [] : [{ name: match[1] ?? '', body: CODE.slice(open, close + 1) }];
  });

/** Les sites qui INSCRIVENT une identité — la propriété, pas la convention de nom. */
const registeringSites = () => methodBodies().filter((m) => m.body.includes(REGISTER) && m.name !== '_registerUser');

describe('#20826 — la loi d identité précède toute jonction, sur chaque site qui inscrit', () => {
  /**
   * **Une garde négative dont le relevé rend `[]` reste verte.** Ce témoin
   * prouve que la dérivation trouve bien les deux portes connues — sans lui,
   * les suivants passeraient sur un ensemble vide.
   */
  it('dérive les sites qui inscrivent une identité', () => {
    const names = registeringSites().map((site) => site.name);

    expect(names).toContain('_authenticateJWTUser');
    expect(names).toContain('_authenticateAnonymousUser');
  });

  /** Et le découpage est APPARIÉ : un corps ne contient pas la méthode suivante. */
  it('découpe les corps à l accolade appariée', () => {
    const jwt = registeringSites().find((site) => site.name === '_authenticateJWTUser');

    expect(jwt).toBeDefined();
    expect(jwt?.body.includes('_authenticateAnonymousUser')).toBe(false);
    expect(jwt?.body.includes('handleDisconnection')).toBe(false);
  });

  it('chaque site appelle la loi', () => {
    const silent = registeringSites().filter((site) => !site.body.includes(LAW));

    expect(silent.map((site) => site.name)).toEqual([]);
  });

  /**
   * LA propriété du lot : la loi est en AMONT de la première jonction. Un
   * déplacement de l'appel sous le premier `join` fait tomber ce témoin, là où
   * « le site appelle la loi » resterait vert.
   */
  it('chaque site appelle la loi AVANT sa première jonction de room', () => {
    const tooLate = registeringSites().filter((site) => {
      const firstJoin = firstJoinAt(site.body);
      if (firstJoin < 0) return false;
      const law = site.body.indexOf(LAW);
      return law < 0 || law > firstJoin;
    });

    expect(tooLate.map((site) => site.name)).toEqual([]);
  });

  /**
   * **Le témoin d'ordre ne doit pas pouvoir devenir VIDE en silence.** Si plus
   * aucune jonction n'est reconnue dans les portes, le témoin ci-dessus passe
   * sans rien exercer — c'est le troisième défaut que l'audit a mesuré.
   */
  it('reconnaît une jonction dans chaque site, sinon le témoin d ordre est vide', () => {
    const blind = registeringSites().filter((site) => firstJoinAt(site.body) < 0);

    expect(blind.map((site) => site.name)).toEqual([]);
  });
});
