/**
 * TOUT PONT DE `CallService` VERS LE SOCKET EST CÂBLÉ DANS `server.ts` (#23568).
 *
 * `CallService` ne détient pas d'`io`. Chaque comportement que les écrivains
 * terminaux NON-SOCKET doivent au pair — diffuser `call:ended`, annoncer un
 * départ, invalider le cache de signal, notifier un « appel manqué » — passe donc
 * par un RAPPEL que `server.ts` branche sur `CallEventsHandler` au démarrage.
 *
 * **Un pont non câblé est un no-op SILENCIEUX.** Le setter existe, le service
 * l'appelle, le champ reste `null`, et la garde `if (!notifier) return` avale le
 * tout sans un mot. C'est exactement le défaut de #23568 : la notification
 * « appel manqué » n'était atteignable que depuis les gestionnaires Socket.IO, si
 * bien qu'une fin d'appel par REST écrivant `missed` ne prévenait personne — la
 * sonnerie fantôme de l'appelé s'éteignait (cette poussée-là passait déjà) sans
 * qu'il apprenne jamais qu'on l'avait appelé.
 *
 * Ce cliquet est à inventaire VIDE : il n'y a pas de pont légitimement non
 * câblé. Quand il tombe, la réparation est la ligne de câblage dans `server.ts`,
 * jamais une entrée d'exemption.
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const RACINE = join(__dirname, '..');

const lire = (relatif: string): string => readFileSync(join(RACINE, relatif), 'utf8');

/**
 * Les setters de rappel de `CallService`, relevés à l'indentation de MEMBRE
 * (deux espaces) pour ne pas confondre avec un appel imbriqué dans un corps.
 */
const settersDePont = (source: string): readonly string[] =>
  [...new Set(
    [...source.matchAll(/^ {2}(set[A-Za-z]+)\(/gm)].map((m) => m[1])
  )].sort();

describe('les ponts de CallService vers le socket sont câblés (#23568)', () => {
  const service = lire('services/CallService.ts');
  const serveur = lire('server.ts');
  const ponts = settersDePont(service);

  it('voit bien des setters de pont — sinon une regex cassée passerait au vert', () => {
    expect(ponts.length).toBeGreaterThanOrEqual(6);
    // Deux témoins d'ancrage : le pont historique et celui de ce lot.
    expect(ponts).toContain('setCallEndedBroadcaster');
    expect(ponts).toContain('setMissedCallNotifier');
  });

  it('voit bien des appels de câblage dans server.ts — sinon un fichier vide passerait au vert', () => {
    expect(serveur).toContain('setCallEndedBroadcaster');
  });

  it('n’a AUCUN pont non câblé — inventaire vide, sans exemption', () => {
    const nonCables = ponts.filter((pont) => !serveur.includes(`${pont}(`));

    expect(nonCables).toEqual([]);
  });
});
