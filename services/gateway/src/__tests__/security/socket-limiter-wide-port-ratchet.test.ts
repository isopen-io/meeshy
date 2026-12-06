/**
 * LE CLIQUET DES PORTS LARGES DE `SocketRateLimiter` (#22274).
 *
 * ## Ce qu'il garde, en une phrase
 *
 * Aucune déclaration de CONSOMMATION de la passerelle ne nomme
 * `SocketRateLimiter` entier : un port déclare `Pick<SocketRateLimiter, …>` sur
 * ce qu'il utilise. Les trois rôles qui doivent tenir la classe entière — la
 * fabrique, le porteur du singleton, l'instanciation — sont reconnus par leur
 * FORME, pas par leur fichier.
 *
 * ## Pourquoi cette propriété, et pas la complétude d'un double
 *
 * #22161 voulait étendre le cliquet de #22029 aux doubles INJECTÉS, sur le
 * discriminant « une propriété `rateLimiter` dont la valeur est un objet
 * littéral déclarant `checkLimit` ». Mesuré, les quinze sites ainsi relevés
 * alimentent des dépendances déclarées `Pick<SocketRateLimiter, 'checkLimit'>` :
 * leur littéral est COMPLET contre son contrat, et le gate A (#6160) les
 * garderait de lui-même au premier élargissement — en situ, son compte passe de
 * 76 à 78 et il ROUGIT.
 *
 * Ce que #21946 a cassé n'était donc pas un double partiel de plus, mais le
 * seul des trois ports qui déclarait la classe entière. La largeur du port
 * décide du code d'erreur, et `TS2740` — rendu dès quatre méthodes manquantes —
 * est muselé par le gate A. Le détail et la table des codes mesurés vivent dans
 * `helpers/socket-limiter-port-sweep.ts`.
 *
 * > **La propriété à garder est en PRODUCTION, pas dans le harnais** : un port
 * > qui déclare son usage rend le compilateur capable de voir le double, et un
 * > cliquet sur la production est décidable là où un cliquet sur la forme d'un
 * > littéral de test ne l'était pas.
 *
 * ## La borne de non-vacuité passe AVANT la règle
 *
 * Une garde négative dont le balayage rend `[]` reste verte, et pour la pire
 * des raisons. Les trois premiers témoins prouvent donc que le balayage VOIT
 * les déclarations de ce module et sait DISTINGUER ses formes.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { resolve as resolvePath } from 'node:path';

import {
  balayerPortsDuLimiteur,
  depouiller,
  formeDeDeclaration,
  portsLarges,
} from '../helpers/socket-limiter-port-sweep';
import type { SocketRateLimiter } from '../../utils/socket-rate-limiter';

const SRC = resolvePath(__dirname, '..', '..');

/**
 * LE GEL DE TYPE de la propriété que ce lot restaure, et le seul témoin de ce
 * fichier qui s'exécute chez le COMPILATEUR plutôt qu'à l'exécution.
 *
 * Le balayage ci-dessous garde la LARGEUR des ports ; il ne prouve pas ce que
 * cette largeur ACHÈTE. Celui-ci le prouve : contre un port narrow, un double
 * écrit à la main qui n'en porte pas la méthode est une ERREUR de compilation.
 *
 * `@ts-expect-error` est l'instrument juste parce qu'il rougit dans les DEUX
 * sens. Si la propriété cesse d'être vraie — un port réélargi, un `any` qui
 * s'invite — l'erreur attendue disparaît et `TS2578` paraît, que le gate A
 * (#6160) ne muselle pas. Un `expect()` d'exécution, lui, ne peut rien dire
 * d'une assignation que `isolatedModules` ne typecheque plus (#10203).
 *
 * La forme modélise le scénario RÉEL — un port narrow élargi d'une méthode,
 * contre un double qui satisfaisait l'ancien — donc le `Pick` CHEVAUCHE le
 * double : `checkLimit` est une propriété connue, seule `spend` manque, et le
 * diagnostic est `TS2741` à la ligne de la DÉCLARATION.
 *
 * La première rédaction écrivait `Pick<SocketRateLimiter, 'spend'>` ← `{
 * checkLimit }`, sans chevauchement : TypeScript y rend `TS2353` (propriété
 * EXCÉDENTAIRE) à la ligne de la PROPRIÉTÉ, que la directive ne couvrait pas —
 * deux erreurs au gate A au lieu de zéro, dont un `TS2578`. Le sondage isolé
 * qui avait « vérifié l'instrument dans les deux sens » portait, lui, sur un
 * `Pick` chevauchant : il mesurait une AUTRE forme que celle écrite ici.
 *
 * > **Un code d'erreur et sa POSITION dépendent de la forme exacte de
 * > l'assignation, pas de la famille à laquelle on la range** — et une
 * > directive de suppression est posée sur une LIGNE, donc une erreur qui
 * > change de ligne échappe à une garde qui, elle, n'a pas bougé. Une mesure
 * > faite sur une forme voisine n'atteste pas celle qu'on écrit.
 *
 * La déclaration tient donc sur UNE ligne : il n'y a alors aucune ligne
 * intérieure où un diagnostic puisse atterrir hors de la portée de la
 * directive.
 */
// @ts-expect-error — `spend` manque : exactement TS2741, que le gate A VOIT (et jamais TS2740, qu'il muselle).
const doubleAuPortElargiDUneMethode: Pick<SocketRateLimiter, 'checkLimit' | 'spend'> = { checkLimit: async () => true };
void doubleAuPortElargiDUneMethode;

describe('Un port de SocketRateLimiter déclare ce qu’il UTILISE (#22274)', () => {
  it('le balayage VOIT les déclarations de ce module — sinon la règle ne dirait rien', () => {
    const sites = balayerPortsDuLimiteur(SRC);
    expect(sites.length).toBeGreaterThan(10);
    expect(sites.some((s) => s.forme === 'port-narrow')).toBe(true);
  });

  it('il voit les trois rôles qui tiennent la classe ENTIÈRE, et ne les confond pas avec un port', () => {
    const formes = new Set(balayerPortsDuLimiteur(SRC).map((s) => s.forme));
    expect(formes.has('fabrique')).toBe(true);
    expect(formes.has('singleton')).toBe(true);
    expect(formes.has('instanciation')).toBe(true);
  });

  it('il DÉPOUILLE les commentaires, les chaînes et les imports — sans quoi il rendrait de la prose', () => {
    const source = [
      "import { SocketRateLimiter } from './socket-rate-limiter';",
      '/** Un bloc qui NOMME SocketRateLimiter en prose. */',
      '// Une ligne qui nomme SocketRateLimiter en prose.',
      "logger.info('SocketRateLimiter initialized');",
    ].join('\n');
    const lignes = depouiller(source).split('\n');
    expect(lignes).toHaveLength(4);
    expect(lignes.every((l) => formeDeDeclaration(l) === null)).toBe(true);
  });

  it('AUCUN port large — inventaire VIDE', () => {
    const larges = portsLarges(SRC).map((s) => `${s.fichier}:${s.ligne}`);
    expect(larges).toEqual([]);
  });

  it('un port NARROW est reconnu, et son ÉLARGISSEMENT ne l’est plus', () => {
    expect(formeDeDeclaration("  readonly rateLimiter: Pick<SocketRateLimiter, 'checkLimit'>;")).toBe('port-narrow');
    expect(formeDeDeclaration('  readonly rateLimiter: SocketRateLimiter;')).toBe('port-large');
  });

  it('`ReturnType<typeof getSocketRateLimiter>` est un port LARGE — c’est la forme qui a cassé #21946', () => {
    expect(formeDeDeclaration('  readonly rateLimiter: ReturnType<typeof getSocketRateLimiter>;')).toBe('port-large');
  });

  it('un PARAMÈTRE large est vu comme un champ large — c’est le même contrat', () => {
    expect(formeDeDeclaration('  rateLimiter: SocketRateLimiter,')).toBe('port-large');
    expect(formeDeDeclaration("  rateLimiter: Pick<SocketRateLimiter, 'spend'>,")).toBe('port-narrow');
  });

  it('les trois rôles qui DOIVENT tenir la classe entière ne sont pas des ports', () => {
    expect(formeDeDeclaration('export function getSocketRateLimiter(): SocketRateLimiter {')).toBe('fabrique');
    expect(formeDeDeclaration('let rateLimiterInstance: SocketRateLimiter | null = null;')).toBe('singleton');
    expect(formeDeDeclaration('    rateLimiterInstance = new SocketRateLimiter();')).toBe('instanciation');
    expect(formeDeDeclaration('export class SocketRateLimiter {')).toBe(null);
  });

  it('le discriminant est SOUSTRACTIF : un `Pick<>` ne couvre pas un port large sur la même ligne', () => {
    // La leçon que #22029 a payée par une mutation — reconnaître la forme
    // conforme AVANT de chercher le défaut ouvre une échappatoire. Ici, retirer
    // le `Pick<>` laisse le nom nu visible, donc le verdict reste `port-large`.
    const ligne = "  f(a: Pick<SocketRateLimiter, 'spend'>, b: SocketRateLimiter): void;";
    expect(formeDeDeclaration(ligne)).toBe('port-large');
  });

  it('une ligne qui ne nomme pas la classe ne rend AUCUNE forme', () => {
    expect(formeDeDeclaration('  readonly rateLimiter: CaptureRateLimiter;')).toBe(null);
  });
});
