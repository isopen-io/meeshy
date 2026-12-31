/**
 * LE CLIQUET DU CŒUR UNIQUE — un cinquième exemplaire du mécanisme rougit
 * (#23447).
 *
 * Le mécanisme « dépenser, puis rendre si rien n'a bougé, borné par une
 * allocation » a été écrit QUATRE fois avant d'avoir un cœur
 * (`undoable-socket-budget.ts`, #23405), et la cinquième copie a été évitée de
 * justesse — par la main qui l'écrivait, pas par un témoin. Ce fichier est ce
 * témoin.
 *
 * ## Ce qu'il juge
 *
 * Il relève **tout site de production qui APPELLE `x.giveBack(`** — un rendu de
 * jeton sur un limiteur — et exige que chacun DÉCLARE son rôle. Il ne cherche
 * pas le mot « once » ni une forme de garde : une copie du mécanisme peut
 * s'écrire avec un booléen, un `Set`, un drapeau sur un objet ; ce qu'elle ne
 * peut PAS éviter, c'est de rendre un jeton.
 *
 * > **Un inventaire déclare un RÔLE par site, pas un report.** Les deux rôles
 * > ci-dessous sont des mécanismes DIFFÉRENTS, instruits séparément ; les
 * > confondre transformerait « décidé autrement » en « pas encore migré ».
 *
 * ## Ce qu'il NE VOIT PAS — à dire, parce qu'un zéro TU se lit comme une absence
 *
 * | forme | pourquoi elle échappe |
 * |---|---|
 * | `const { giveBack } = limiter; giveBack(…)` | le rendu perd son receveur, donc le point |
 * | un rendu passé en rappel (`undo: limiter.giveBack.bind(…)`) | appelé ailleurs, sous un autre nom |
 * | un rendu dans un paquet hors de `services/gateway/src` | hors de la racine balayée |
 *
 * Aucune de ces formes n'existe aujourd'hui dans la racine (mesuré). La
 * première est la seule plausible, et elle resterait attrapée par le troisième
 * témoin tant qu'elle vit dans une des cinq familles.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import * as fs from 'fs';
import * as path from 'path';

const SRC = path.resolve(__dirname, '../../..');

/**
 * Le rôle de chaque site de production qui rend un jeton. Une entrée EN TROP
 * est un site neuf, à instruire — jamais à geler sans raison écrite ; une
 * entrée EN MOINS est un site réparé, et retirer sa ligne fait partie du
 * correctif.
 */
const ROLES: Readonly<Record<string, string>> = {
  // #26902 — pas un limiteur de socket : les essais de codes de dossier. Un dossier OUVERT n'était pas un essai
  // raté, sa place se rend ; l'ouverture est consommée par le coffre et ne se rejoue pas.
  'routes/me/kernel.ts': 'dossier-ouvert-par-son-code',
  // LE CŒUR, et le seul site autorisé à porter la mécanique bornée par une allocation.
  'socketio/utils/undoable-socket-budget.ts': 'le-coeur',
  // #23409 — un rendu DIRECT, sans allocation : le seau horaire des avis de
  // capture borne les ÉCRITURES, et son jeton se rend au MESSAGE qui n'a rien
  // écrit. Ce n'est pas la famille de l'idempotence, et l'allocation de REJEU
  // n'y aurait aucun sens.
  'services/messaging/contentCaptureNotices.ts': 'rendu-direct-sans-allocation',
  // #24284 — pas un limiteur de socket : le quota du JOUR d'une personne avec l'agent, dont une question
  // se rend quand la réponse n'est pas partie. Une question reçue ne se rejoue pas : rien à borner.
  'services/official-agent/assistant.ts': 'question-du-jour-non-servie',
};

const walk = (dir: string, out: string[] = []): string[] => {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') walk(full, out);
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out;
};

const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/**
 * Un APPEL de rendu, jamais une déclaration. Les cinq ports de limiteur
 * ÉCRIVENT `giveBack(key, config, spent): Promise<void>` dans leur type, et le
 * limiteur la définit : le point du receveur est ce qui sépare « rend un
 * jeton » de « nomme la méthode ».
 */
const GIVES_BACK = /\.\s*giveBack\s*\(/;

const givesBackAToken = (): readonly string[] =>
  walk(SRC)
    .filter((file) => GIVES_BACK.test(stripComments(fs.readFileSync(file, 'utf8'))))
    .map((file) => path.relative(SRC, file).split(path.sep).join('/'))
    .sort();

describe('le cœur du rendu de budget socket est UNIQUE (#23447)', () => {
  it('le balayage voit bien le dépôt — sinon un inventaire vide serait un balayage aveugle', () => {
    expect(walk(SRC).length).toBeGreaterThan(500);
    expect(givesBackAToken()).toContain('socketio/utils/undoable-socket-budget.ts');
  });

  it('chaque site qui REND un jeton a son rôle déclaré, et aucun autre n’en rend', () => {
    expect(givesBackAToken()).toEqual(Object.keys(ROLES).sort());
  });

  it('les cinq familles DÉCLARENT au-dessus du cœur : aucune ne porte la mécanique', () => {
    const familles = [
      'message-send-budget.ts',
      'reaction-budget.ts',
      'capture-budget.ts',
      'call-leave-budget.ts',
      'call-recording-budget.ts',
    ];

    for (const famille of familles) {
      const source = stripComments(fs.readFileSync(path.join(SRC, 'socketio/utils', famille), 'utf8'));

      // Ni le rendu lui-même, ni la garde d'idempotence qui l'accompagne.
      expect(source).not.toMatch(GIVES_BACK);
      expect(source).not.toMatch(/given\s*\?\?=/);
      // Et chacune passe bien par le cœur.
      expect(source).toMatch(/from '\.\/undoable-socket-budget\.js'/);
    }
  });
});
