/**
 * ## Le cliquet des sites d'émission de `mention:created` (#20970)
 *
 * `mention:created` porte le TEXTE d'un message vers une room PERSONNELLE.
 * #20897 a posé sur cet événement deux gardes par destinataire — la mort du
 * lien d'entrée (#20896) et la demande de message en attente — dans l'unité
 * `socketio/emitMentionCreated.ts`, et a écrit que « le chemin d'envoi l'émet
 * déjà ». L'audit adversarial a mesuré que le chemin d'ENVOI émettait son
 * PROPRE bloc, deux fois, à deux fichiers de l'unité :
 * `MessageHandler.broadcastNewMessage` et
 * `MeeshySocketIOManager._broadcastNewMessage`. Les deux copies n'avaient que
 * la demande en attente et l'auto-mention — donc **pas la porte des liens** —
 * sur le chemin de loin le plus fréquenté.
 *
 * Ce que ce cliquet gèle n'est PAS une garde : c'est le fait qu'il n'y ait
 * **qu'un seul site d'émission**. Un septième bloc déplié ferait rougir ce
 * fichier avant d'avoir à redécouvrir la garde manquante — et la leçon du
 * dépôt est écrite dans `editedAudience.ts` : « une règle qui doit être retapée
 * à chaque site est une règle qu'un site finira par ne pas avoir ».
 *
 * ### L'inventaire est EXACT, pas un plancher
 *
 * `expect(sites).toEqual([UNIQUE])`, jamais `toContain` ni `length >= 1` : une
 * borne qui ne compte pas ses sites garde contre un balayage VIDE, pas contre
 * un balayage PARTIEL. C'est la correction que
 * `helpers/attachment-pending-key-sweep.ts` s'est appliquée au cycle 183.
 *
 * ### Les commentaires sont BLANCHIS, et c'est mesuré
 *
 * Le doc-comment de `emitMentionCreated` et celui de `mentionRecipients`
 * CITENT la forme fautive pour l'expliquer. Un balayage qui les compte rend un
 * verdict faux sur sa propre documentation — ce qui s'est produit une fois
 * (`mentionCreatedWiringSweep`, #20897) et a coûté la relecture du cliquet
 * plutôt que celle du code.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC_DIR = join(__dirname, '..');

/** Le site UNIQUE, celui qui porte la loi. */
const SITE_UNIQUE = 'socketio/emitMentionCreated.ts';

/**
 * Blanchit les commentaires de ligne et de bloc en PRÉSERVANT les sauts de
 * ligne, pour que le numéro de ligne rendu reste celui du fichier. Les chaînes
 * ne sont pas touchées : la forme cherchée est un accès de propriété
 * (`SERVER_EVENTS.MENTION_CREATED`), qui ne peut pas vivre dans un littéral
 * sans cesser d'être une émission.
 */
const sansCommentaires = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, (bloc) => bloc.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (ligne) => ligne.replace(/[^\n]/g, ' '));

const fichiersDeProduction = (dir: string): string[] =>
  readdirSync(dir).flatMap((entree) => {
    const chemin = join(dir, entree);
    if (statSync(chemin).isDirectory()) {
      return entree === '__tests__' || entree === 'node_modules' ? [] : fichiersDeProduction(chemin);
    }
    return entree.endsWith('.ts') && !entree.endsWith('.test.ts') ? [chemin] : [];
  });

type SiteEmission = { readonly fichier: string; readonly ligne: number };

/**
 * **Ce qui est cherché est toute MENTION du nom d'événement, pas la forme
 * `.emit(…)`** — et la différence est mesurée, pas théorique.
 *
 * Le dépôt émet déjà par VARIABLE ailleurs : `relationEvents.ts:61` et
 * `PostReactionHandler.ts:148` font `const event = cond ? SERVER_EVENTS.A :
 * SERVER_EVENTS.B` puis `.emit(event, …)`. Un cliquet qui ne reconnaîtrait que
 * `.emit(SERVER_EVENTS.MENTION_CREATED` serait donc contournable par une forme
 * que le dépôt écrit COURAMMENT, sans que personne ne cherche à le contourner.
 *
 * La contrepartie est assumée : un fichier de production qui voudrait seulement
 * NOMMER cet événement (un registre, une table de types) ferait rougir ce
 * cliquet. C'est le bon arbitrage — un tel besoin se déclare en modifiant cette
 * liste, ce qui est précisément le moment où quelqu'un relit la question.
 */
const NOM_EVENEMENT = /SERVER_EVENTS\.MENTION_CREATED/;

const sitesDEmission = (): SiteEmission[] =>
  fichiersDeProduction(SRC_DIR).flatMap((chemin) =>
    sansCommentaires(readFileSync(chemin, 'utf-8'))
      .split('\n')
      .flatMap((ligne, index) =>
        NOM_EVENEMENT.test(ligne)
          ? [{ fichier: relative(SRC_DIR, chemin), ligne: index + 1 }]
          : [],
      ),
  );

describe('les sites d\'émission de `mention:created` (#20970)', () => {
  it('le balayage VOIT la forme qu\'il cherche — sinon un inventaire vide passerait au vert', () => {
    // Le cliquet rend un inventaire d'UN élément. Un balayage cassé (mauvaise
    // racine, regex qui ne matche plus la forme du dépôt, blanchiment trop
    // large) en rendrait ZÉRO, et `toEqual([SITE_UNIQUE])` rougirait — mais
    // pour la mauvaise raison, et personne ne saurait laquelle. Ce témoin
    // sépare les deux verdicts.
    expect(sitesDEmission().length).toBeGreaterThan(0);
  });

  it('n\'émet `mention:created` que depuis l\'unité qui porte la loi', () => {
    expect(sitesDEmission().map((site) => site.fichier)).toEqual([SITE_UNIQUE]);
  });

  it('attrape la forme par VARIABLE, que le dépôt écrit déjà ailleurs', () => {
    // `relationEvents.ts` et `PostReactionHandler.ts` émettent par variable. Un
    // cliquet qui ne verrait que `.emit(SERVER_EVENTS.…)` laisserait un
    // septième émetteur passer sous cette forme — et il n'aurait pas eu à être
    // malin pour cela.
    const parVariable = 'const evenement = SERVER_EVENTS.MENTION_CREATED;\nio.to(r).emit(evenement, charge);';

    expect(NOM_EVENEMENT.test(sansCommentaires(parVariable))).toBe(true);
    expect(/\.emit\(\s*SERVER_EVENTS\.MENTION_CREATED/.test(parVariable)).toBe(false);
  });

  it('blanchit les commentaires : la prose qui CITE la forme fautive ne compte pas', () => {
    const avecProse = [
      '/** io.to(x).emit(SERVER_EVENTS.MENTION_CREATED, {}) — la forme interdite */',
      '// io.to(x).emit(SERVER_EVENTS.MENTION_CREATED, {})',
      'const sain = 1;',
    ].join('\n');

    expect(NOM_EVENEMENT.test(sansCommentaires(avecProse))).toBe(false);
    // …et le blanchiment ne mange pas le CODE qui suit, ni ne décale les lignes.
    expect(sansCommentaires(avecProse).split('\n')).toHaveLength(3);
    expect(sansCommentaires(avecProse).split('\n')[2]).toBe('const sain = 1;');
  });
});
