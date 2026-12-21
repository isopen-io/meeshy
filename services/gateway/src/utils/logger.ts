/**
 * Logger utilitaire pour le service Fastify
 * Basé sur Fastify logger avec formatage personnalisé
 */

export interface Logger {
  info: (message: string, ...args: any[]) => void;
  error: (message: string, ...args: any[]) => void;
  warn: (message: string, ...args: any[]) => void;
  debug: (message: string, ...args: any[]) => void;
}

class MeeshyLogger implements Logger {
  /**
   * #24770 — une Error passée en argument rendait « {} ».
   *
   * `JSON.stringify(new Error(x))` vaut `{}` : `message` et `stack` ne sont pas
   * énumérables. Les ~495 appels `logger.error('…', error)` du paquet
   * écrivaient donc une ligne qui S'EXÉCUTE et ne DIT rien — le pire des deux
   * mondes, puisque rien ne signale qu'elle est muette.
   *
   * La réparation est ici, à la RACINE, et non aux sites d'appel : un lot qui
   * aurait converti onze appels en `logError` aurait laissé les 484 autres
   * muets, cassé quatre harnais qui doublent ce module sans `logError`, et
   * doublé les lignes là où l'appelant journalise déjà. La forme du détail est
   * celle que `logError` compose, pour que les deux chemins écrivent la même
   * chose.
   */
  private formatMessage(level: string, message: string, ...args: any[]): string {
    const timestamp = new Date().toISOString();
    const formattedArgs = args.length > 0 ? ' ' + args.map(arg => {
      if (arg instanceof Error) {
        const causeCode = 'code' in arg && typeof arg.code === 'string' ? ` [code=${arg.code}]` : '';
        return `${arg.message}${causeCode}${arg.stack ? `\n${arg.stack}` : ''}`;
      }
      return typeof arg === 'object' ? JSON.stringify(arg) : String(arg);
    }).join(' ') : '';

    return `[${timestamp}] ${level.toUpperCase()}: ${message}${formattedArgs}`;
  }

  info(message: string, ...args: any[]): void {
    // CRITICAL BUG FIX — the info() body was EMPTY, silently dropping every
    // log line emitted via this logger (including the entire call subsystem
    // that imports `../utils/logger` rather than `../utils/logger-enhanced`).
    // Reason this matters today: production was completely blind to
    // `call:initiate`, `call:signal`, `Signal forwarded`, etc., making it
    // impossible to tell whether the SDP answer from the callee was being
    // relayed or not. Restoring the standard console.log keeps the format
    // consistent with error() and warn() and lights up the missing trail.
    console.log(this.formatMessage('info', message, ...args));
  }

  error(message: string, ...args: any[]): void {
    console.error(this.formatMessage('error', message, ...args));
  }

  warn(message: string, ...args: any[]): void {
    console.warn(this.formatMessage('warn', message, ...args));
  }

  debug(message: string, ...args: any[]): void {
    // Same root cause as info(): the body was empty — debug() was silently
    // dropping every line even with NODE_ENV=development / DEBUG=true.
    if (process.env.NODE_ENV === 'development' || process.env.DEBUG === 'true') {
      console.debug(this.formatMessage('debug', message, ...args));
    }
  }
}

// Instance singleton
export const logger = new MeeshyLogger();

// Utility pour les logs d'erreur avec compatibilité Fastify
/**
 * Trace une erreur — et la fait SORTIR.
 *
 * L'ancienne version déléguait au seul logger reçu. Or `server.ts` construit
 * Fastify avec `logger: false` : `fastify.log` est le no-op d'`abstract-logging`,
 * dont les méthodes existent, ne rejettent pas, et n'écrivent rien. Comme 166
 * des 172 appels du dépôt lui passent `fastify.log` (ou `request.log`, le même
 * objet), la quasi-totalité des erreurs de route étaient écrites nulle part.
 *
 * Constaté le 2026-08-18 : un 500 reproductible sur
 * `POST /anonymous/join/:linkId` n'a laissé aucune ligne structurée en
 * production. Seul le `prisma:error` brut du client Prisma a fuité — et il ne
 * nomme ni la route, ni l'appelant. Un logger d'erreurs muet est pire que pas
 * de logger : le code se lit comme s'il traçait.
 *
 * La ligne part donc TOUJOURS par le `logger` de ce module, qui écrit sur la
 * console et dont on voit la sortie en production. Le logger reçu est servi EN
 * PLUS quand il sait émettre — les rares appelants qui en passent un vrai ne
 * perdent rien, et pour `fastify.log` cet appel supplémentaire est un no-op.
 */
export function logError(loggerOrMessage: any, message?: string | unknown, error?: unknown): void {
  // Six appels du dépôt emploient la signature à DEUX arguments
  // (`logError('Error fetching categories', error, { source })`). Le message
  // humain y arrive en position `logger` et la cause en position `message` :
  // la ligne sortait, amputée de ce qu'elle voulait dire. On la rattrape ici
  // plutôt que de la mutiler.
  const calledWithoutLogger = typeof loggerOrMessage === 'string';
  const sink = calledWithoutLogger ? null : loggerOrMessage;
  const text = calledWithoutLogger ? loggerOrMessage : String(message ?? '');
  const cause = calledWithoutLogger ? message : error;

  const causeCode = cause instanceof Error && 'code' in cause ? cause.code : undefined;
  const code = typeof causeCode === 'string' ? ` [code=${causeCode}]` : '';
  const detail = cause instanceof Error
    ? `${cause.message}${code}${cause.stack ? `\n${cause.stack}` : ''}`
    : String(cause);

  logger.error(text, detail);

  if (sink && typeof sink.error === 'function') {
    try {
      sink.error(text);
      if (cause instanceof Error) {
        sink.error(cause.message);
        sink.error(cause.stack);
      } else {
        sink.error(String(cause));
      }
    } catch {
      // Un logger d'appelant qui casse ne doit pas emporter la trace : la
      // ligne est déjà partie par `logger.error` ci-dessus.
    }
  }
}

/**
 * Trace un avertissement — et le fait SORTIR.
 *
 * Même défaut que `logError` avant #3617, jamais corrigé pour ce niveau
 * (#5415) : la fonction ne servait QUE le `logger` reçu, en appelant
 * `logger.warn(...)` sur le PARAMÈTRE — jamais sur le singleton `logger` de
 * ce module, malgré le nom identique. Sous `logger: false`, `fastify.log`
 * (et `request.log`, le même objet) est le no-op d'`abstract-logging` : ses
 * méthodes existent, ne rejettent pas, et n'écrivent rien. La branche
 * `else`/`catch` qui écrivait réellement en console n'était donc jamais
 * atteinte pour les 32 sites du dépôt qui lui passent `fastify.log` /
 * `request.log`.
 *
 * La ligne part donc TOUJOURS par le `logger` de ce module, qui écrit sur la
 * console — le logger reçu (`sink`) est servi EN PLUS quand il sait émettre.
 */
export function logWarn(sink: any, message: string, error?: unknown): void {
  const hasCause = error !== undefined;
  const detail = hasCause
    ? (error instanceof Error ? `${error.message}${error.stack ? `\n${error.stack}` : ''}` : String(error))
    : undefined;

  if (detail !== undefined) {
    logger.warn(message, detail);
  } else {
    logger.warn(message);
  }

  if (sink && typeof sink.warn === 'function') {
    try {
      sink.warn(message);
      if (hasCause) {
        sink.warn(error instanceof Error ? error.message : String(error));
      }
    } catch {
      // Un logger d'appelant qui casse ne doit pas emporter la trace : la
      // ligne est déjà partie par `logger.warn` ci-dessus.
    }
  }
}

export default logger;
