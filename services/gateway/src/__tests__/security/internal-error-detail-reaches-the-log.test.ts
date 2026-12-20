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
 * ## La réparation est allée à la RACINE, et c'est ce qui a décidé du témoin
 *
 * Le premier remède converti onze appels en `logError`. Il était faux sur trois
 * plans, et l'audit adversarial les a mesurés : il laissait **484 autres appels
 * muets**, il a **cassé quatre harnais** qui doublent `utils/logger` sans
 * `logError` (3 suites, 14 témoins rouges — et une cinquième suite VERTE pour
 * la mauvaise raison, parce qu'elle n'assertait que `statusCode`), et il
 * **doublait** la ligne là où l'appelant journalise déjà.
 *
 * `MeeshyLogger.formatMessage` rend donc désormais une Error au lieu de
 * `JSON.stringify`, ce qui répare les ~495 sites d'un coup, ne touche aucun
 * site d'appel et ne casse aucun harnais.
 *
 * > **Un défaut qui se répète à N sites se répare à sa racine, ou pas.**
 * > Corriger les sites qu'un lot touche laisse les autres muets ET fait croire
 * > la classe fermée.
 *
 * Ce témoin mesure donc la forme de PRODUCTION (`logger.error(msg, error)`) en
 * plus des formes de `logError` et de l'`enhancedLogger`, les deux qui PERDENT
 * comprises — les figer est ce qui empêche de les réintroduire en croyant
 * qu'elles marchent. Il garde des FORMES, pas des SITES : l'inventaire des
 * sites du paquet est porté par #24803.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

import { logError, logger } from '../../utils/logger';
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

describe('la forme de PRODUCTION — `logger.error(message, error)`', () => {
  let capture: ReturnType<typeof captureLogs>;

  beforeEach(() => {
    capture = captureLogs();
  });

  afterEach(() => {
    capture.restore();
  });

  /**
   * C'est la forme que ~495 sites du paquet emploient, et celle que le premier
   * jet de ce témoin NE MESURAIT PAS : il n'exerçait que `logError`, en lui
   * passant `console` comme puits. Les deux chemins écrivant sur
   * `console.error`, l'assertion passait quel que soit l'état de la forme de
   * production — elle le laissait croire sans le prouver.
   *
   * > **Un témoin qui exerce une forme VOISINE de celle de la production
   * > atteste la voisine.** La question n'est pas « ai-je couvert la fonction ? »
   * > mais « ai-je appelé ce que le code appelle, comme il l'appelle ? ».
   */
  it('écrit le message de l’exception — la ligne que ~495 sites posent', () => {
    logger.error('[Probe] boom', new Error(SENTINELLE));

    const written = capture.lines();
    expectSinkSpoke(written);
    expect(written).toContain('[Probe] boom');
    expect(written).toContain(SENTINELLE);
  });

  it('écrit aussi la PILE, pas seulement le message', () => {
    logger.error('[Probe] boom', new Error(SENTINELLE));

    expect(capture.lines()).toContain('internal-error-detail-reaches-the-log');
  });

  it('écrit le `code` d’une exception qui en porte un (Prisma, fs, réseau)', () => {
    const cause = Object.assign(new Error(SENTINELLE), { code: 'P2002' });

    logger.error('[Probe] boom', cause);

    expect(capture.lines()).toContain('[code=P2002]');
  });

  it('n’a pas changé le rendu d’un objet ORDINAIRE — il reste du JSON', () => {
    logger.error('[Probe] contexte', { conversationId: 'c-1' });

    expect(capture.lines()).toContain('{"conversationId":"c-1"}');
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
