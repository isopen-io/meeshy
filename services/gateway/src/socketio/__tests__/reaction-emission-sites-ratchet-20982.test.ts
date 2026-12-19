/**
 * @jest-environment node
 *
 * #20982 — L'INVENTAIRE PAR SITE de la famille des réactions, et pourquoi il
 * fallait un second instrument.
 *
 * `unqueued-family-verdict-sweep` (#20045) garde les familles émises HORS de la
 * file : sa table est indexée par NOM D'ÉVÉNEMENT, et elle refuse d'y accepter
 * une famille que la file sait déjà rejouer. `reaction:added` EST une famille
 * enfilée — donc elle ne peut pas y figurer, et **un SITE qui déserte sa
 * famille y est invisible par construction.**
 *
 * C'est exactement ce qui est arrivé : `reflectCallReactionOnBubble`, cinquième
 * transport des réactions, émettait à la room de la conversation et n'appelait
 * ni la file hors ligne ni la remontée de liste. Le balayage par famille était
 * VERT à côté de lui.
 *
 * > **Un balayage par famille ne voit pas un site qui déserte sa famille.** La
 * > propriété gardée — « cette famille est enfilée » — est vraie, et elle
 * > n'implique pas celle qu'on croit lire : « chaque producteur de cette
 * > famille enfile ». C'est la forme jumelle, du côté de l'instrument, de
 * > « une règle qu'il faut retaper à chaque site est une règle qu'un site
 * > finira par ne pas avoir ».
 *
 * D'où ce cliquet, qui pose la question à l'autre bout : **QUI écrit
 * `SERVER_EVENTS.REACTION_ADDED` / `REACTION_REMOVED` ?** La réponse est gelée
 * à l'ensemble ci-dessous, chaque entrée avec sa raison. Un sixième transport
 * qui réécrit l'émission à la main fait rougir ce témoin avant d'avoir perdu
 * une seule réaction.
 *
 * La généralisation — le même inventaire par SITE pour les AUTRES familles
 * enfilées (`message:new`, `message:edited`, `message:attachment-updated`…) —
 * est son propre suivi : ce lot ferme la famille qui a saigné, il ne refait pas
 * l'instrument du dépôt.
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join, relative, sep } from 'path';

import { isHandWrittenSource, walk } from '../../__tests__/helpers/file-size-sweep';

const SRC_ROOT = join(__dirname, '../..');

/**
 * Les sites de PRODUCTION qui ont le droit de nommer ces deux constantes, et ce
 * qu'ils font.
 *
 * Les deux premiers ÉMETTENT. Les deux suivants ne diffusent rien : ils
 * DÉCLARENT la correspondance entre une famille de file et son nom sur le fil,
 * ou le type d'une porte. Les distinguer n'est pas cosmétique — une émission
 * ajoutée dans un fichier de contrat serait une émission hors transport, et le
 * commentaire est ce qui permet au prochain lecteur de le voir.
 */
const SITES_ADMIS: Readonly<Record<string, string>> = {
  // ÉMET — la source unique des trois audiences (room, file hors ligne, liste),
  // partagée par les quatre routes REST, le chemin d'agent et, depuis #20982,
  // la réaction posée pendant un appel.
  'socketio/broadcastReactionMutation.ts': 'le transport des trois audiences',
  // ÉMET — le transport SOCKET (`reaction:add` / `reaction:remove`), qui honore
  // les trois audiences par lui-même depuis #7545.
  'socketio/handlers/ReactionHandler.ts': 'le transport socket, trois audiences honorées sur place',
  // DÉCLARE — la carte famille de file → nom sur le fil, et ses témoins de type.
  'socketio/queuedEventContract.ts': 'la carte des familles rejouées, aucune émission',
  // DÉCLARE — le type de la porte d'émission anonymisée.
  'socketio/serverEmit.ts': 'le type de la porte, aucune émission',
};

const CONSTANTES = ['SERVER_EVENTS.REACTION_ADDED', 'SERVER_EVENTS.REACTION_REMOVED'] as const;

const sitesQuiNomment = (): readonly string[] =>
  walk(SRC_ROOT, isHandWrittenSource)
    .filter((path) => {
      const text = readFileSync(path, 'utf8');
      return CONSTANTES.some((constante) => text.includes(constante));
    })
    .map((path) => relative(SRC_ROOT, path).split(sep).join('/'))
    .sort();

describe('#20982 — l’inventaire par SITE de la famille des réactions', () => {
  it('voit un corpus substantiel — sinon un balayage vide passerait au vert', () => {
    // La forme du piège est connue (`file-size-sweep.ts` § SelecteurDeFichier) :
    // une racine ou un sélecteur faux rend `[]`, et un cliquet posé dessus est
    // vert sur rien. Le seuil est grossier exprès : il ne garde pas un nombre,
    // il garde le fait qu'on a bien balayé le service.
    expect(walk(SRC_ROOT, isHandWrittenSource).length).toBeGreaterThan(500);
  });

  it('n’admet que les transports et les contrats, chacun avec sa raison', () => {
    expect(sitesQuiNomment()).toEqual(Object.keys(SITES_ADMIS).sort());
  });

  it('chaque site admis existe et nomme bien une des deux constantes', () => {
    const morts = Object.keys(SITES_ADMIS).filter((site) => {
      const text = readFileSync(join(SRC_ROOT, site), 'utf8');
      return !CONSTANTES.some((constante) => text.includes(constante));
    });

    // Une entrée qui a POURRI — fichier renommé, émission déplacée — rend ce
    // cliquet plus permissif en silence : c'est la moitié que l'égalité
    // ci-dessus ne peut pas voir, et c'est la leçon de #20045.
    expect(morts).toEqual([]);
  });
});
