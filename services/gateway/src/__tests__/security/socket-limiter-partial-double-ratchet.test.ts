/**
 * LE CLIQUET DES DOUBLES PARTIELS DE `socket-rate-limiter` (#22029).
 *
 * ## Pourquoi un cliquet À INVENTAIRE VIDE, là où ses aînés portent une dette
 *
 * `response-schema-stub-ratchet` borne une dette et force sa décrue, pour une
 * raison mesurée : 84 de ses 87 suites restaient VERTES quand on retirait leur
 * bouchon, donc le retirer n'apprenait rien et le faire d'un coup aurait rendu
 * le dépôt rouge pour rien.
 *
 * Ici l'arbitrage est l'INVERSE, et c'est l'issue qui le tranche : la forme
 * conforme existe déjà (`limiterModuleDouble`), elle tient en six lignes, et la
 * conversion ne demande aucune décision par site. Porter une dette reviendrait
 * à garder 78 sites dont chacun périmera au prochain budget ajouté — et le
 * dépôt a déjà écrit cette règle TROIS fois sans qu'elle se propage.
 *
 * > **Une règle ne se propage pas depuis son énoncé : elle vaut là où quelqu'un
 * > l'a récitée.** C'est pour cela que la moitié qui compte est le cliquet, pas
 * > la conversion : réparer les 78 répare l'INSTANT.
 *
 * ## Ce qu'il refuse, et ce qu'il n'a pas à juger
 *
 * Il refuse toute fabrique de `jest.mock` de ce module qui ne passe pas par
 * `limiterModuleDouble` — dans les DEUX orthographes de spécificateur, le
 * relevé de #21945 en ayant raté cinq sur six en cherchant `socket-rate-limiter'`
 * avec sa quote de fin.
 *
 * Il ne juge PAS la complétude d'une instance écrite à la main, parce qu'elle
 * n'est pas décidable : `getSocketRateLimiter: () => mockGetSocketRateLimiter()`
 * rend un objet construit ailleurs, piloté dans le corps de la suite. En
 * n'admettant que la forme DÉRIVÉE, il n'y a plus de classe indécidable — donc
 * aucun verdict rendu sur une intuition, et aucun inventaire à porter.
 *
 * ## La borne de non-vacuité passe AVANT la règle
 *
 * Une garde négative dont le balayage rend `[]` reste verte, et pour la pire des
 * raisons. Les deux premiers témoins prouvent donc que le balayage VOIT les
 * doubles de ce module et sait les DISTINGUER — sans quoi la règle ne dirait
 * rien.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { resolve as resolvePath } from 'node:path';

import {
  balayerDoublesDuLimiteur,
  doublesQuiReenumerent,
  methodesPubliquesDuLimiteur,
  verdictDeFabrique,
} from '../helpers/socket-limiter-double-sweep';
import { limiterModuleDouble } from '../helpers/socket-rate-limiter-double';

const SRC = resolvePath(__dirname, '..', '..');
const MODULE_DU_LIMITEUR = resolvePath(SRC, 'utils', 'socket-rate-limiter.ts');

describe('Les doubles de socket-rate-limiter DÉRIVENT leur complétude (#22029)', () => {
  it('le balayage VOIT les doubles de ce module — sinon la règle ne dirait rien', () => {
    const sites = balayerDoublesDuLimiteur(SRC);
    expect(sites.length).toBeGreaterThan(50);
    expect(sites.every((s) => /socket-rate-limiter(\.js)?$/.test(s.specificateur))).toBe(true);
  });

  it('il voit les DEUX orthographes de spécificateur — le relevé de #21945 en a raté cinq sur six', () => {
    const specificateurs = balayerDoublesDuLimiteur(SRC).map((s) => s.specificateur);
    expect(specificateurs.some((s) => s.endsWith('socket-rate-limiter'))).toBe(true);
    expect(specificateurs.some((s) => s.endsWith('socket-rate-limiter.js'))).toBe(true);
  });

  it('AUCUNE fabrique ne réénumère la table ni l’instance — inventaire VIDE', () => {
    const fautifs = doublesQuiReenumerent(SRC).map((s) => s.fichier);
    expect(fautifs).toEqual([]);
  });

  it('une réénumération passée par le point d’extension `module:` est VUE', () => {
    // Trouvé par une mutation de ce lot : le discriminant rendait `conforme`
    // dès qu'il voyait `limiterModuleDouble`, AVANT de chercher la table. Un
    // cliquet qui reconnaît une forme conforme avant de chercher le défaut se
    // laisse contourner par sa propre échappatoire.
    const corps = `limiterModuleDouble({ module: { SOCKET_RATE_LIMITS: { MESSAGE_SEND: {} } } })`;
    expect(verdictDeFabrique(corps)).toBe('table-reenumeree');
  });

  it('surcharger UN membre espionné par `instance:` n’est PAS une réénumération', () => {
    // Un premier jet cherchait `checkLimit:` et accusait les quatre suites de
    // #22036, qui exposent légitimement un `checkLimit` espionné.
    const corps = `limiterModuleDouble({ probes: { allowed: f }, instance: { checkLimit: espion } })`;
    expect(verdictDeFabrique(corps)).toBe('conforme');
  });

  it('monter le VRAI limiteur est conforme — c’est la forme la plus fidèle', () => {
    // Le fixtur NE porte PAS d'appel littéral à `jest.requireActual` : le
    // balayage de #6519 lit le TEXTE des suites et précharge ce qu'il y trouve,
    // donc un faux spécificateur écrit ici le ferait rougir sur un module
    // inexistant. Mesuré en livrant #22029 — `'x'` a rendu
    // `require-actual-bun-parity` ROUGE. Le discriminant n'en a pas besoin : il
    // ne lit que l'instanciation de la classe, la table et les deux fabriques.
    const corps = `const a = actuel(); const shared = new a.SocketRateLimiter();
      return { ...a, SocketRateLimiter: jest.fn(() => shared), getSocketRateLimiter: () => shared };`;
    expect(verdictDeFabrique(corps)).toBe('conforme');
  });

  it('un objet qui se SUBSTITUE à l’instance est vu, dans les deux fabriques', () => {
    expect(verdictDeFabrique(`({ getSocketRateLimiter: () => ({ checkLimit: f }) })`)).toBe('instance-reenumeree');
    expect(verdictDeFabrique(`({ SocketRateLimiter: jest.fn(() => ({ checkLimit: f })) })`)).toBe('instance-reenumeree');
  });

  it('le double rend TOUTES les méthodes publiques du limiteur, dérivées de sa source', () => {
    const attendues = methodesPubliquesDuLimiteur(MODULE_DU_LIMITEUR);
    expect(attendues).toContain('spend');
    expect(attendues).toContain('giveBack');
    expect(attendues).toContain('getTrackedCount');

    const double = limiterModuleDouble({ actual: {}, probes: { allowed: () => true } });
    const instance = (double.getSocketRateLimiter as () => Record<string, unknown>)();
    const manquantes = attendues.filter((m) => typeof instance[m] !== 'function');
    expect(manquantes).toEqual([]);
  });

  it('les deux fabriques du module rendent la MÊME instance — deux chemins, un magasin', () => {
    const double = limiterModuleDouble({ actual: {}, probes: { allowed: () => true } });
    const parFonction = (double.getSocketRateLimiter as () => unknown)();
    const parClasse = new (double.SocketRateLimiter as new () => unknown)();
    expect(parFonction).toBe(parClasse);
  });

  it('`module` surcharge un export du module SANS perdre le reste de `actual`', () => {
    const faux = () => 'surchargé';
    const double = limiterModuleDouble({
      actual: { SOCKET_RATE_LIMITS: { X: 1 }, checkSocketRateLimit: () => 'réel' },
      probes: { allowed: () => true },
      module: { checkSocketRateLimit: faux },
    });
    expect(double.checkSocketRateLimit).toBe(faux);
    expect(double.SOCKET_RATE_LIMITS).toEqual({ X: 1 });
  });
});
