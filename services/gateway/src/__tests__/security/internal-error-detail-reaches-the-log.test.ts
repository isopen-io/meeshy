/**
 * Le détail d'une exception ATTEINT le journal — mesuré, pas supposé (#24770).
 *
 * #24770 retire le texte des exceptions de toute charge servie sous un 500. Son
 * critère de fin a donc DEUX moitiés, et la seconde est la plus facile à croire
 * sans la vérifier : « le journal garde le détail côté serveur ».
 *
 * L'audit adversarial du lot a mesuré que **deux** de ses sites ne la tenaient
 * pas, et dans les deux cas la ligne de journal EXISTAIT :
 *
 * - `routes/voice/analysis.ts` — le lot avait RETIRÉ sa ligne en invoquant ses
 *   six appelants, qui appellent bien `logger.error('…', error)`. Mais ce
 *   `logger` est le `MeeshyLogger` de `utils/logger.ts`, dont `formatMessage`
 *   fait `JSON.stringify(arg)` pour un objet — et `JSON.stringify(new Error(x))`
 *   vaut `{}`, `message` et `stack` n'étant pas énumérables. Les six routes
 *   écrivaient donc « [VoiceRoutes] … error: {} ».
 * - `routes/attachments/metadata.ts` — `logger.error('…', { error })` sur un
 *   `enhancedLogger.child(…)`, dont la signature est
 *   `error(message, error?: Error | unknown, context?)`. L'OBJET ENVELOPPANT
 *   arrive en 2ᵉ position, donc `error instanceof Error` est faux et la cause
 *   n'est pas dépouillée.
 *
 * > **Une ligne de journal qui s'exécute n'est pas une ligne de journal qui
 * > DIT quelque chose.** La question à poser à tout correctif qui retire un
 * > texte d'une réponse n'est pas « ce chemin journalise-t-il ? » mais **« que
 * > CONTIENT ce qu'il journalise ? »** — et elle se répond en lisant la sortie,
 * > jamais la présence de l'appel.
 *
 * Ce témoin mesure les quatre formes en présence, y compris les deux qui
 * PERDENT : les figer est ce qui empêche de les réintroduire en croyant
 * qu'elles marchent. Il ne garde que les formes, pas les sites — l'inventaire
 * des ~967 sites du paquet qui emploient une forme perdante est hors de ce lot
 * et porté par son issue.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

import { logError } from '../../utils/logger';
import { enhancedLogger } from '../../utils/logger-enhanced';

const SENTINELLE = 'connect ECONNREFUSED 10.0.0.4:27017';

/**
 * Capture les DEUX puits du paquet, parce qu'ils ne sont pas le même et que
 * s'adresser au mauvais rend un témoin VIDE — donc vert sur une assertion
 * négative, pour la raison exacte que ce fichier existe pour attraper.
 * `MeeshyLogger` écrit par `console.*` ; `enhancedLogger` est un pino, qui
 * écrit sur `process.stdout`.
 */
function captureLogs(): { readonly lines: () => string; readonly restore: () => void } {
  const written: string[] = [];
  const push = (...args: unknown[]) => {
    written.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
  };
  const spies: Array<{ mockRestore: () => void }> = (['error', 'warn', 'log', 'info'] as const).map((k) =>
    jest.spyOn(console, k).mockImplementation(push)
  );
  spies.push(
    jest.spyOn(process.stdout, 'write').mockImplementation(((chunk: unknown) => {
      push(typeof chunk === 'string' ? chunk : String(chunk));
      return true;
    }) as never)
  );
  return { lines: () => written.join('\n'), restore: () => spies.forEach((s) => s.mockRestore()) };
}

/**
 * Un témoin dont le puits est muet rend la chaîne VIDE, et une assertion
 * négative y passe sans rien prouver. Toute assertion `not.toContain` de ce
 * fichier exige donc d'abord que le puits ait PARLÉ.
 */
function expectSinkSpoke(written: string): void {
  expect(written.length).toBeGreaterThan(0);
}

describe('ce que chaque forme de journal ÉCRIT vraiment d’une exception', () => {
  let capture: ReturnType<typeof captureLogs>;

  beforeEach(() => {
    capture = captureLogs();
  });

  afterEach(() => {
    capture.restore();
  });

  it('`logError(logger, message, error)` GARDE le message de l’exception', () => {
    logError(console as unknown as { error: (m: string) => void }, '[Probe] boom', new Error(SENTINELLE));

    expect(capture.lines()).toContain(SENTINELLE);
  });

  it('`logError` garde aussi une cause qui n’est PAS une Error', () => {
    logError(console as unknown as { error: (m: string) => void }, '[Probe] boom', 'plain string cause');

    expect(capture.lines()).toContain('plain string cause');
  });

  it('PERD tout : `JSON.stringify` d’une Error ne rend ni `message` ni `stack`', () => {
    // C'est le mécanisme exact de `MeeshyLogger.formatMessage`, et la raison
    // pour laquelle `logger.error('…', error)` écrit « {} ».
    expect(JSON.stringify(new Error(SENTINELLE))).toBe('{}');
  });
});

describe('enhancedLogger — la POSITION de la cause décide de ce qui est écrit', () => {
  let capture: ReturnType<typeof captureLogs>;

  beforeEach(() => {
    capture = captureLogs();
  });

  afterEach(() => {
    capture.restore();
  });

  it('la cause en SECONDE position est dépouillée — le message survit', () => {
    const logger = enhancedLogger.child({ module: 'Probe' });

    logger.error('boom', new Error(SENTINELLE));

    expect(capture.lines()).toContain(SENTINELLE);
  });

  it('la cause en seconde position survit AVEC un contexte en troisième', () => {
    const logger = enhancedLogger.child({ module: 'Probe' });

    logger.error('boom', new Error(SENTINELLE), { conversationId: 'c-1' });

    const written = capture.lines();
    expect(written).toContain(SENTINELLE);
    expect(written).toContain('c-1');
  });

  it('PERD le détail quand la cause est ENVELOPPÉE dans le contexte (`{ error }`)', () => {
    const logger = enhancedLogger.child({ module: 'Probe' });

    logger.error('boom', { error: new Error(SENTINELLE) });

    // `error instanceof Error` est faux pour l'enveloppe, donc rien n'est
    // dépouillé — la forme s'exécute et n'écrit pas la cause.
    const written = capture.lines();
    // D'ABORD : le puits a-t-il parlé ? Sans cette ligne, le témoin passe aussi
    // quand il écoute le mauvais puits — ce qui est arrivé à son premier jet.
    expectSinkSpoke(written);
    expect(written).toContain('boom');
    expect(written).not.toContain(SENTINELLE);
  });
});
