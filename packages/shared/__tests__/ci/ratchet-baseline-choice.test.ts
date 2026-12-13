/**
 * #23753 — LE CHOIX DE LA BASE D'UN CLIQUET DE VERSION, ÉPROUVÉ.
 *
 * `scripts/ci/ratchet-baseline.sh` décide, pour les deux cliquets de version des
 * packs (#10278 cadres, #23144 stickers), à quoi l'arbre sous test se confronte.
 * Le choix a trois branches et chacune a sa raison :
 *
 * | événement | base | pourquoi |
 * |---|---|---|
 * | POUSSÉE | le SHA d'AVANT la poussée | relire la branche compare le commit à son propre FUTUR |
 * | PULL REQUEST | la branche CIBLE vivante | c'est elle qui attrape `reuses-baseline`, deux contenus sous un numéro |
 * | dispatch, planifié | la branche courante | elle se compare à elle-même : no-op assumé |
 *
 * Les deux témoins de workflow voisins gardent la FORME de l'étape (qu'elle
 * appelle bien ce site, et qu'elle pose `BASE_SHA`). Celui-ci garde ce que la
 * forme ne dit pas : **ce que le site RÉPOND**. Aucun des deux ne subsume
 * l'autre — une étape parfaitement formée appelant un résolveur qui rend
 * toujours la branche rejouerait le défaut sans faire rougir personne.
 *
 * Jouable hors réseau : le script ne va chercher un objet que s'il manque, et
 * les références employées ici sont présentes dans tout clone.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SCRIPT = fileURLToPath(new URL('../../../../scripts/ci/ratchet-baseline.sh', import.meta.url));
const REPO = fileURLToPath(new URL('../../../../', import.meta.url));

const resolve = (env: Readonly<Record<string, string>>): string =>
  execFileSync(SCRIPT, { cwd: REPO, env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

const head = (): string => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).trim();

describe('#23753 — la base d’un cliquet de version est un SHA sur une poussée', () => {
  it('rend le SHA tel quel quand `github.event.before` est posé', () => {
    const before = head();
    expect(resolve({ BASE_SHA: before, BASE_BRANCH: 'dev' })).toBe(before);
  });

  it('ne rend PAS la branche quand les deux sont disponibles — c’est le SHA qui gagne', () => {
    expect(resolve({ BASE_SHA: head(), BASE_BRANCH: 'dev' })).not.toBe('origin/dev');
  });
});

describe('#23753 — hors d’une poussée, la base reste la branche CIBLE vivante', () => {
  it('rend `origin/<branche>` quand `github.event.before` est absent (pull request, dispatch)', () => {
    expect(resolve({ BASE_BRANCH: 'dev' })).toBe('origin/dev');
  });

  it('rend la branche NOMMÉE, jamais `dev` en dur (#10278 — une PR vers `main` ne se compare pas à `dev`)', () => {
    expect(resolve({ BASE_BRANCH: 'main' })).toBe('origin/main');
  });

  it('un SHA NUL — la création d’une branche — retombe sur la branche plutôt que de confronter du vide', () => {
    expect(resolve({ BASE_SHA: '0'.repeat(40), BASE_BRANCH: 'dev' })).toBe('origin/dev');
  });

  it('une chaîne VIDE se lit comme absente : c’est ce que rend `github.event.before` hors d’une poussée', () => {
    expect(resolve({ BASE_SHA: '', BASE_BRANCH: 'dev' })).toBe('origin/dev');
  });
});

describe('#23753 — sans base résoluble, le script REFUSE au lieu de rendre une base muette', () => {
  it('jette quand ni le SHA ni la branche ne sont posés — une base absente rendrait 0 violation en silence', () => {
    expect(() => resolve({ BASE_SHA: '', BASE_BRANCH: '' })).toThrow();
  });
});
