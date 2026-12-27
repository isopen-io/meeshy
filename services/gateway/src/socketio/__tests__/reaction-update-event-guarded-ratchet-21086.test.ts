/**
 * @jest-environment node
 *
 * #21086 — QUI lit l'agrégation d'une réaction, et sous quelle garde.
 *
 * Le cliquet voisin (#20982, `reaction-emission-sites-ratchet-20982.test.ts`)
 * demande « qui ÉMET ? ». Il ne pouvait pas voir ce lot : les cinq émetteurs
 * passaient déjà tous par la source unique des trois audiences, et ce qui leur
 * manquait vivait une ligne PLUS HAUT — la LECTURE d'agrégation qui précède la
 * sortie, et qui emportait tout en tombant.
 *
 * > **Deux instruments, deux questions.** « Qui émet ? » ne dit rien de ce que
 * > l'émetteur a dû lire pour composer sa charge. Un lot qui rend une lecture
 * > récupérable chez UN appelant laisse les autres dans l'état d'avant, et
 * > aucun balayage d'émission ne rougit — c'est exactement ce qui s'est passé
 * > entre #21061 (un émetteur gardé sur cinq) et ce lot.
 *
 * La loi vit donc dans UNE unité — `socketio/reactionUpdateEventBestEffort.ts` —
 * et ce cliquet tient à VIDE l'inventaire des appels de production à
 * `createUpdateEvent` posés ailleurs, pour la famille des réactions de MESSAGE.
 *
 * ## Les familles VOISINES sont inventoriées, pas gardées — et c'est mesuré
 *
 * `CommentReactionService` et `PostReactionService` portent une méthode du même
 * nom, pour d'AUTRES événements, dont les clients ont leurs propres règles de
 * fusion. #21047 a mesuré qu'une famille voisine (la réaction de PIÈCE JOINTE)
 * ne peut PAS prendre ce correctif tel quel : un champ absent y est lu « il n'y
 * en a plus », donc servir la forme dégradée y troquerait une perte pour un
 * EFFACEMENT, c'est-à-dire un défaut pire que celui qu'on corrige.
 *
 * Leurs sites sont donc GELÉS ici avec leur raison, et non admis en silence :
 * le jour où quelqu'un les fait passer par la loi partagée, c'est une décision
 * qui se prend avec la mesure des trois clients, pas un alignement d'écriture.
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join, relative, sep } from 'path';

import { isHandWrittenSource, walk } from '../../__tests__/helpers/file-size-sweep';

const SRC_ROOT = join(__dirname, '../..');

/** Un appel — jamais une déclaration : `async createUpdateEvent(` ne matche pas. */
const APPEL = '.createUpdateEvent(';

/**
 * Les sites de PRODUCTION qui ont le droit d'appeler cette lecture, et pourquoi.
 */
const SITES_ADMIS: Readonly<Record<string, string>> = {
  // LA LOI — l'unique site où la lecture de la famille MESSAGE est tentée, et
  // le seul qui sache quoi faire de son échec : omettre `aggregation`, sans
  // jamais fabriquer d'agrégat de substitution, et laisser partir les deux
  // sorties (diffusion de room, entrée de file hors ligne).
  'socketio/reactionUpdateEventBestEffort.ts': 'la loi partagée des cinq émetteurs (#21061, #21086)',
  // FAMILLE VOISINE — `comment:reaction-*`, dont les règles de fusion clientes
  // n'ont pas été mesurées. Hors périmètre par DÉCISION, pas par oubli.
  'socketio/handlers/CommentReactionHandler.ts': 'famille commentaire, fusion cliente non mesurée',
  // FAMILLE VOISINE — `post:reaction-*`, même raison.
  'socketio/handlers/PostReactionHandler.ts': 'famille publication, fusion cliente non mesurée',
};

const sitesQuiAppellent = (): readonly string[] =>
  walk(SRC_ROOT, isHandWrittenSource)
    .filter((path) => readFileSync(path, 'utf8').includes(APPEL))
    .map((path) => relative(SRC_ROOT, path).split(sep).join('/'))
    .sort();

describe('#21086 — l’inventaire par SITE de la lecture d’agrégation', () => {
  it('voit un corpus substantiel — sinon un balayage vide passerait au vert', () => {
    // La forme du piège est connue (`file-size-sweep.ts` § SelecteurDeFichier) :
    // une racine ou un sélecteur faux rend `[]`, et un cliquet posé dessus est
    // vert sur rien.
    expect(walk(SRC_ROOT, isHandWrittenSource).length).toBeGreaterThan(500);
  });

  it('aucun appel de la famille MESSAGE ne vit hors de la loi partagée', () => {
    expect(sitesQuiAppellent()).toEqual(Object.keys(SITES_ADMIS).sort());
  });

  it('chaque site admis existe et appelle bien la lecture', () => {
    // Une entrée qui a POURRI — fichier renommé, appel déplacé — rend ce
    // cliquet plus permissif en silence : c'est la moitié que l'égalité
    // ci-dessus ne peut pas voir (#20045).
    const morts = Object.keys(SITES_ADMIS).filter(
      (site) => !readFileSync(join(SRC_ROOT, site), 'utf8').includes(APPEL),
    );
    expect(morts).toEqual([]);
  });

  it('les cinq émetteurs de la famille MESSAGE nomment la loi partagée', () => {
    // L'égalité ci-dessus dit « personne n'appelle la lecture à nu ». Elle ne
    // dit pas que les émetteurs appellent la LOI : un émetteur qui cesserait de
    // composer son événement la laisserait verte. Les deux propriétés sont
    // disjointes, et c'est la seconde qui décrit ce que ce lot a livré.
    const EMETTEURS = [
      'socketio/handlers/ReactionHandler.ts',
      'routes/reactions.ts',
      // La réaction de l'agent, sortie de `MeeshySocketIOManager.ts` (#24282).
      'socketio/agent-reaction-bridge.ts',
      'services/calls/callReactionOnBubble.ts',
    ] as const;

    const sansLaLoi = EMETTEURS.filter(
      (site) => !readFileSync(join(SRC_ROOT, site), 'utf8').includes('reactionUpdateEventBestEffort'),
    );
    expect(sansLaLoi).toEqual([]);
  });
});
