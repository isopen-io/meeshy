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
 * ligne, pour que le numéro de ligne rendu reste celui du fichier.
 *
 * **Les chaînes ne sont PAS blanchies, et c'est délibéré** : l'une des formes
 * cherchées EST un littéral (`emit('mention:created', …)`). Blanchir les
 * chaînes rendrait donc le cliquet aveugle à la forme la plus simple de
 * contournement. La version précédente les gardait pour la raison inverse —
 * elle croyait la forme impossible dans une chaîne — et l'audit de #20970 a
 * mesuré le contraire ; le comportement était juste, sa justification fausse.
 *
 * Conséquence acceptée : une chaîne de PROSE hors commentaire qui citerait le
 * nom d'événement ferait rougir le cliquet. Aucun fichier de production n'en
 * contient (mesuré), et un libellé n'a pas à nommer un événement socket.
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
 * **Ce qui est cherché est le NOM, sous toutes ses orthographes — pas la forme
 * `.emit(SERVER_EVENTS.X)`.** L'élargissement s'est fait en deux temps, et les
 * deux fois contre une mesure, jamais contre une intuition.
 *
 * 1. Le dépôt émet déjà par VARIABLE ailleurs : `relationEvents.ts:61` et
 *    `PostReactionHandler.ts:148` font `const event = cond ? A : B` puis
 *    `.emit(event, …)`. Un cliquet restreint à `.emit(SERVER_EVENTS.…` était
 *    donc contournable par un motif que le dépôt écrit COURAMMENT.
 * 2. L'audit adversarial de #20970 a ensuite planté DEUX émissions non gardées
 *    que `SERVER_EVENTS\.MENTION_CREATED` laissait passer, cliquet vert :
 *    `const { MENTION_CREATED: nom } = SERVER_EVENTS` (destructuration) et
 *    `.emit('mention:created', …)` (littéral de chaîne). `SERVER_EVENTS['…']`
 *    et un alias d'import appartiennent à la même famille.
 *
 * D'où les deux branches : le NOM DE CONSTANTE sur une frontière de mot, qui
 * couvre l'accès par point, la destructuration, l'index et l'alias ; et le
 * littéral de chaîne, que la version précédente déclarait impossible — « la
 * forme cherchée ne peut pas vivre dans un littéral sans cesser d'être une
 * émission » — ce qui est exactement faux de `emit('mention:created', …)`.
 *
 * Reste hors d'atteinte d'un balayage de texte : un nom coupé sur deux lignes ou
 * construit par concaténation. Aucun motif de ce genre n'existe en production
 * (mesuré), et les attraper demanderait un analyseur, pas une regex — c'est une
 * borne du MOYEN, à dire plutôt qu'à laisser croire fermée.
 *
 * Contrepartie assumée : un fichier de production qui voudrait seulement NOMMER
 * cet événement — un registre, une table de types — fera rougir ce cliquet.
 * C'est le bon arbitrage, et c'est mesuré : aujourd'hui `\bMENTION_CREATED\b`
 * ne rend qu'un seul fichier dans tout `src/`, donc l'élargissement ne coûte
 * aucun faux positif. Un tel besoin se déclare en modifiant cette liste, ce qui
 * est précisément le moment où quelqu'un relit la question.
 */
const NOM_EVENEMENT = /\bMENTION_CREATED\b|['"`]mention:created['"`]/;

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

  /**
   * Les CINQ orthographes d'une même émission, dont les deux dernières ont été
   * plantées en production par l'audit adversarial de #20970 et laissaient le
   * cliquet VERT. Chacune est un septième émetteur possible, et aucune n'a
   * demandé d'être maligne : trois d'entre elles sont des motifs que le dépôt
   * écrit déjà sur d'autres événements.
   */
  it.each([
    ['accès par point', 'io.to(r).emit(SERVER_EVENTS.MENTION_CREATED, charge);'],
    ['variable intermédiaire', 'const ev = SERVER_EVENTS.MENTION_CREATED;\nio.to(r).emit(ev, charge);'],
    ['destructuration', 'const { MENTION_CREATED: nom } = SERVER_EVENTS;\nio.to(r).emit(nom, charge);'],
    ['accès par index', "io.to(r).emit(SERVER_EVENTS['MENTION_CREATED'], charge);"],
    ['littéral de chaîne', "io.to(r).emit('mention:created', charge);"],
  ])('attrape l\'émission écrite par %s', (_forme, source) => {
    expect(NOM_EVENEMENT.test(sansCommentaires(source))).toBe(true);
  });

  it('les trois dernières formes échappaient au discriminant d\'avant — c\'est pour elles qu\'il a changé', () => {
    const ancien = /\.emit\(\s*SERVER_EVENTS\.MENTION_CREATED/;

    expect(ancien.test('const { MENTION_CREATED: nom } = SERVER_EVENTS;')).toBe(false);
    expect(ancien.test("io.to(r).emit(SERVER_EVENTS['MENTION_CREATED'], charge);")).toBe(false);
    expect(ancien.test("io.to(r).emit('mention:created', charge);")).toBe(false);
  });

  it('blanchit les commentaires : la prose qui CITE la forme fautive ne compte pas', () => {
    const avecProse = [
      "/** io.to(x).emit('mention:created', {}) et SERVER_EVENTS.MENTION_CREATED — les formes interdites */",
      '// io.to(x).emit(SERVER_EVENTS.MENTION_CREATED, {})',
      'const sain = 1;',
    ].join('\n');

    expect(NOM_EVENEMENT.test(sansCommentaires(avecProse))).toBe(false);
    // …et le blanchiment ne mange pas le CODE qui suit, ni ne décale les lignes.
    expect(sansCommentaires(avecProse).split('\n')).toHaveLength(3);
    expect(sansCommentaires(avecProse).split('\n')[2]).toBe('const sain = 1;');
  });
});
