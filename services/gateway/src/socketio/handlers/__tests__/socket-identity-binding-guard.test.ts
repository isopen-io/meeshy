/**
 * #20826 — **la loi d'identité est posée AVANT toute jonction, sur CHAQUE
 * porte d'authentification**, et la liste des portes se DÉRIVE du fichier.
 *
 * Pourquoi un témoin de SOURCE et pas seulement des témoins de comportement :
 * les sept témoins de `AuthHandler.identity-rebind.test.ts` exercent les deux
 * portes qui existent aujourd'hui. Ils ne disent rien d'une TROISIÈME — et
 * c'est l'affirmation qu'une énumération écrite à la main ne peut pas porter
 * (leçon 261 : la seconde moitié, « ce sont les seules », n'est presque jamais
 * vérifiée). Ici la liste n'est pas écrite : elle est relevée sur les
 * déclarations `private async _authenticate…` du fichier.
 *
 * Et l'ORDRE est la propriété qui compte. Une garde posée après la première
 * jonction laisserait la socket d'Alice DANS les rooms de Bob : un défaut pire
 * que celui qu'on corrige. Le témoin compare donc deux POSITIONS dans le corps
 * de chaque porte, pas la simple présence d'un appel.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const SOURCE = readFileSync(join(__dirname, '..', 'AuthHandler.ts'), 'utf8');

/** Les verbes par lesquels une porte fait rejoindre une room, directement ou non. */
const JOIN_VERBS = ['admitPersonalRooms(', 'socket.join(', 'joinUserConversations(', 'joinE2EEDeviceRoom(', 'joinConversationRoomsWithRetry('];

const LAW = 'admitSocketIdentity(';

/**
 * Les corps des portes d'authentification, DÉRIVÉS du fichier : toute méthode
 * `private async _authenticate…`. Une porte neuve entre ici sans que personne
 * ne l'ajoute.
 */
const authenticationGates = (): readonly { readonly name: string; readonly body: string }[] => {
  const declarations = [...SOURCE.matchAll(/private async (_authenticate\w*)\s*\(/g)];
  return declarations.map((match, index) => {
    const start = match.index ?? 0;
    const next = declarations[index + 1]?.index ?? SOURCE.length;
    return { name: match[1] ?? '', body: SOURCE.slice(start, next) };
  });
};

describe('#20826 — la loi d identité précède toute jonction, sur chaque porte', () => {
  /**
   * **Une garde négative dont le relevé rend `[]` reste verte.** Ce témoin
   * prouve d'abord que la dérivation TROUVE des portes — sans lui, les deux
   * suivants passeraient sur un ensemble vide.
   */
  it('relève les portes d authentification du fichier', () => {
    const names = authenticationGates().map((gate) => gate.name);

    expect(names.length).toBeGreaterThanOrEqual(2);
    expect(names).toContain('_authenticateJWTUser');
    expect(names).toContain('_authenticateAnonymousUser');
  });

  it('chaque porte APPELLE la loi', () => {
    const silent = authenticationGates().filter((gate) => !gate.body.includes(LAW));

    expect(silent.map((gate) => gate.name)).toEqual([]);
  });

  /**
   * LA propriété du lot : la loi est en AMONT de la première jonction. Un
   * déplacement de l'appel sous le premier `join` fait tomber ce témoin, là où
   * « la porte appelle la loi » resterait vert.
   */
  it('chaque porte appelle la loi AVANT sa première jonction de room', () => {
    const tooLate = authenticationGates().filter((gate) => {
      const law = gate.body.indexOf(LAW);
      const joins = JOIN_VERBS.map((verb) => gate.body.indexOf(verb)).filter((at) => at >= 0);
      if (joins.length === 0) return false;
      return law < 0 || law > Math.min(...joins);
    });

    expect(tooLate.map((gate) => gate.name)).toEqual([]);
  });
});
