/**
 * Enhanced Structured Logger
 *
 * Format unifié Gateway : YYYY-MM-DD HH:MM:SS UTC [LEVEL] [GWY] [Module] Message {context}
 *
 * Provides production-grade structured logging with:
 * - Pino for high-performance JSON logging
 * - Log levels: trace, debug, info, warn, error, fatal
 * - PII hashing for security compliance
 * - Sampling in production (reduces log volume)
 * - Context enrichment (request ID, user ID, etc.)
 * - Error stack traces
 * - Unified format with [GWY] prefix for log aggregation
 *
 * @module logger-enhanced
 */

import pino from 'pino';
import { createHmac, randomBytes } from 'crypto';
import { redactReaderFileUrl } from './redact-reader-file-url';

const isProduction = process.env.NODE_ENV === 'production';

/**
 * PII (Personally Identifiable Information) fields to hash
 */
const PII_FIELDS = [
  'userId', 'newUserId', 'email', 'newEmail', 'pendingEmail', 'ipAddress', 'ip', 'phoneNumber', 'phone',
  'username', 'displayName', 'firstName', 'lastName', 'identifier', 'birthDate',
];

/**
 * Un condensé sans secret se retrouve en essayant tous les numéros. La clé vient de celle des jetons, sous un
 * préfixe à elle ; sans elle (tests, scripts), une clé tirée au démarrage suffit à suivre une valeur dans le journal.
 */
const piiKey = createHmac('sha256', process.env.JWT_SECRET || randomBytes(32)).update('meeshy:log-pii:v1').digest();

function hashPII(value: string): string {
  return createHmac('sha256', piiKey)
    .update(value)
    .digest('hex')
    .substring(0, 16);
}

const CIRCULAR = '[circulaire]';
const TRUNCATED = '[tronqué]';

/** Ce qu'une ligne décrit au plus : des objets qui se citent tous entre eux se relisent une fois par chemin. */
const MAX_OBJECTS_PER_LINE = 5_000;

type Walk = { readonly ancestors: ReadonlySet<object>; readonly visits: { count: number } };

/**
 * Une `Error` n'a aucune propriété énumérable : parcourue par `Object.entries`
 * elle s'écrit `{}`, et la ligne qui devait nommer la panne se tait (#26451).
 */
function describeError(error: Error, walk: Walk): Record<string, unknown> {
  const { name, message, stack, cause, code } = error as Error & { cause?: unknown; code?: unknown };
  return {
    name,
    message,
    stack,
    ...(typeof code === 'string' || typeof code === 'number' ? { code } : {}),
    ...(cause !== undefined ? { cause: redactValue(cause, walk) } : {}),
  };
}

function redactField(key: string, value: unknown, walk: Walk): unknown {
  if (!PII_FIELDS.includes(key) || value === null || value === undefined) return redactValue(value, walk);
  return typeof value === 'string' ? `#${hashPII(value)}` : '[redacted]';
}

function redactValue(value: unknown, walk: Walk): unknown {
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  if (Buffer.isBuffer(value)) return `[Buffer ${value.length} o]`;
  if (walk.ancestors.has(value)) return CIRCULAR;
  if (walk.visits.count >= MAX_OBJECTS_PER_LINE) return TRUNCATED;
  walk.visits.count += 1;

  const within: Walk = { ancestors: new Set(walk.ancestors).add(value), visits: walk.visits };
  if (value instanceof Error) return describeError(value, within);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, within));
  if (value instanceof Set) return [...value].map((item) => redactValue(item, within));
  if ('toJSON' in value && typeof value.toJSON === 'function') return redactValue(value.toJSON(), within);

  const entries = value instanceof Map
    ? [...value].map(([key, item]): [string, unknown] => [String(key), item])
    : Object.entries(value);
  return Object.fromEntries(entries.map(([key, item]) => [key, redactField(key, item, within)]));
}

/**
 * Le contexte d'une ligne de journal, données personnelles masquées. Ne lève
 * jamais sur un cycle, et son coût est borné : un journal n'emporte pas l'appelant.
 */
export function redactPII(obj: any): any {
  return redactValue(obj, { ancestors: new Set(), visits: { count: 0 } });
}

/**
 * ANSI color codes for terminal output
 */
const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',   // INFO
  yellow: '\x1b[33m',  // WARN
  red: '\x1b[31m',     // ERROR
  magenta: '\x1b[35m', // FATAL
  cyan: '\x1b[36m',    // DEBUG
  gray: '\x1b[90m',    // TRACE
};

const LEVELS: Readonly<Record<number, { readonly label: string; readonly color: string }>> = {
  10: { label: 'TRACE', color: colors.gray },
  20: { label: 'DEBUG', color: colors.cyan },
  30: { label: 'INFO', color: colors.green },
  40: { label: 'WARN', color: colors.yellow },
  50: { label: 'ERROR', color: colors.red },
  60: { label: 'FATAL', color: colors.magenta },
};

/**
 * Format: 2026-01-28T17:36:02.667Z [LEVEL] [GWY] [Module] [Function] {"msg":"...", "data": {...}}
 * La production n'écrit pas les couleurs ANSI ; rien d'autre ne la distingue.
 */
function formatLine(logObject: any): string {
  const { time, level, msg, pid, hostname, module, func, function: functionName, env, service, ...data } = logObject;
  const { label, color } = LEVELS[level] ?? LEVELS[30];
  const caller = func || functionName;
  const parts = [
    isProduction ? `[${label}]` : `${color}[${label}]${colors.reset}`,
    '[GWY]',
    `[${module || 'Gateway'}]`,
    ...(caller ? [`[${caller}]`] : []),
  ].join(' ');
  const line = { msg: msg || '', ...(Object.keys(data).length > 0 ? { data } : {}) };

  return `${new Date(time).toISOString()} ${parts} ${JSON.stringify(line)}`;
}

/**
 * Custom stream pour formatter les logs avant écriture
 */
class FormattedStream {
  write(chunk: string) {
    try {
      const logObj = JSON.parse(chunk);
      if (logObj.time && logObj.level) {
        process.stdout.write(formatLine(logObj) + '\n');
        return;
      }
    } catch (e) {
      // Si parsing échoue, écrire tel quel
    }
    process.stdout.write(chunk);
  }
}

/**
 * Create Pino logger instance with custom formatting
 */
const logger = pino({
  level: process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug'),

  // Base configuration
  base: {
    env: process.env.NODE_ENV || 'development',
    service: 'meeshy-gateway'
  },

  // Redact sensitive fields
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'password',
      'token',
      'secret',
      'apiKey'
    ],
    remove: true
  },

  // Serializers for common objects
  serializers: {
    req: pino.stdSerializers.req,
    res: pino.stdSerializers.res,
    err: pino.stdSerializers.err
  },

  // Timestamp format ISO
  timestamp: pino.stdTimeFunctions.isoTime
}, new FormattedStream() as any);

// Le formatting est géré par le custom stream, pas besoin d'override stdout

/**
 * Sampling helper for production (log only X% of debug messages)
 */
function shouldSample(level: string): boolean {
  if (!isProduction || level !== 'debug') {
    return true;
  }

  // Sample 10% of debug logs in production
  const samplingRate = parseFloat(process.env.LOG_SAMPLING_RATE || '0.1');
  return Math.random() < samplingRate;
}

type LogContext = Record<string, any>;

/**
 * Les six niveaux, écrits UNE fois pour la racine et pour chaque enfant.
 * `trace` et `debug` s'arrêtent AVANT de masquer le contexte quand leur niveau
 * est éteint : le masquage est la part coûteuse d'une ligne.
 */
function levelMethods(target: pino.Logger) {
  const verbose = (level: 'trace' | 'debug') => (message: string, context?: LogContext): void => {
    if (!target.isLevelEnabled(level) || !shouldSample(level)) return;
    target[level](redactPII(context ?? {}), message);
  };
  const plain = (level: 'info' | 'warn') => (message: string, context?: LogContext): void => {
    target[level](redactPII(context ?? {}), message);
  };
  const failure = (level: 'error' | 'fatal') => (message: string, error?: Error | unknown, context?: LogContext): void => {
    target[level](redactPII({ ...context, error }), message);
  };

  return {
    /** Very detailed, disabled in production */
    trace: verbose('trace'),
    /** Detailed information for debugging, sampled in production */
    debug: verbose('debug'),
    info: plain('info'),
    warn: plain('warn'),
    /** Error messages with stack traces */
    error: failure('error'),
    /** Application-breaking errors */
    fatal: failure('fatal'),
  };
}

/**
 * Enhanced logger with additional features
 */
export const enhancedLogger = {
  ...levelMethods(logger),

  /**
   * Child logger with additional context
   */
  child(bindings: LogContext) {
    return levelMethods(logger.child(redactPII(bindings)));
  }
};

/**
 * Notification-specific logger
 */
export const notificationLogger = enhancedLogger.child({
  module: 'notifications'
});

/**
 * Security audit logger (always logged, never sampled)
 */
export const securityLogger = {
  logAttempt(action: string, context: Record<string, any>) {
    logger.warn(
      {
        ...redactPII(context),
        action,
        type: 'SECURITY_ATTEMPT'
      },
      `Security attempt: ${action}`
    );
  },

  logViolation(action: string, context: Record<string, any>) {
    logger.error(
      {
        ...redactPII(context),
        action,
        type: 'SECURITY_VIOLATION'
      },
      `Security violation: ${action}`
    );
  },

  logSuccess(action: string, context: Record<string, any>) {
    logger.info(
      {
        ...redactPII(context),
        action,
        type: 'SECURITY_SUCCESS'
      },
      `Security action: ${action}`
    );
  }
};

const ROOT_PERF_STEPS = new Set([
  'ws.message.send',
  'ws.message.send-with-attachments',
  'messaging.handleMessage'
]);

const DEFAULT_PERF_SLOW_MS = 100;

function perfSlowThresholdMs(): number {
  const raw = process.env.PERF_LOG_SLOW_MS;
  if (!raw) {
    return DEFAULT_PERF_SLOW_MS;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_PERF_SLOW_MS;
}

/**
 * Performance logger for tracking slow operations
 */
export const performanceLogger = {
  start(operationName: string) {
    const startTime = Date.now();

    return {
      end: (context?: Record<string, any>) => {
        const duration = Date.now() - startTime;
        const level = duration > 1000 ? 'warn' : 'info';

        logger[level](
          {
            ...redactPII(context || {}),
            operation: operationName,
            durationMs: duration
          },
          `Operation completed: ${operationName}`
        );
      }
    };
  },

  /**
   * Phase A real-time instrumentation — wraps an async fn with a
   * start/end pair of structured logs carrying durationMs. The end
   * log is still emitted when the fn throws (with error:true) and the
   * original error is rethrown so callers see no behavioural change.
   *
   * Convention: `step` follows `snake.dotted` (e.g. `messaging.saveMessage`)
   * and `context` MUST include `clientMessageId` for end-to-end correlation
   * when the wrapped call is on the message-send path.
   *
   * Levels: start logs and fast non-root end logs go to DEBUG; only end
   * logs of root steps (ROOT_PERF_STEPS) and of steps whose durationMs
   * reaches PERF_LOG_SLOW_MS (default 100ms) reach INFO. Error end logs
   * stay at WARN unconditionally.
   */
  async withTiming<T>(
    step: string,
    fn: () => Promise<T>,
    context: Record<string, any> = {}
  ): Promise<T> {
    const startTime = Date.now();
    logger.debug(
      redactPII({ ...context, step, phase: 'start' }),
      `perf:${step}`
    );
    try {
      const result = await fn();
      const durationMs = Date.now() - startTime;
      const endLevel =
        durationMs >= perfSlowThresholdMs() || ROOT_PERF_STEPS.has(step)
          ? 'info'
          : 'debug';
      logger[endLevel](
        redactPII({ ...context, step, phase: 'end', durationMs }),
        `perf:${step}`
      );
      return result;
    } catch (err) {
      const durationMs = Date.now() - startTime;
      logger.warn(
        redactPII({
          ...context,
          step,
          phase: 'end',
          durationMs,
          error: true,
          errorMessage: err instanceof Error ? err.message : String(err)
        }),
        `perf:${step}`
      );
      throw err;
    }
  }
};

/**
 * Request logger middleware for Fastify
 */
export function requestLogger() {
  return async (request: any, reply: any) => {
    const startTime = Date.now();
    const requestId = request.id || `req_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    // Attach request ID
    request.requestId = requestId;

    // Log incoming request
    enhancedLogger.info('Incoming request', {
      requestId,
      method: request.method,
      url: redactReaderFileUrl(request.url),
      userAgent: request.headers['user-agent'],
      ip: request.ip
    });

    // Log response when finished
    reply.addHook('onSend', async () => {
      const duration = Date.now() - startTime;
      const level = reply.statusCode >= 400 ? 'warn' : 'info';

      enhancedLogger[level]('Request completed', {
        requestId,
        method: request.method,
        url: redactReaderFileUrl(request.url),
        statusCode: reply.statusCode,
        durationMs: duration
      });
    });
  };
}

/**
 * Helper function for direct console.log replacement
 * Usage: gwLog('info', 'CacheStore', 'Message', { context: 'data' })
 * Format: [YYYY-MM-DD HH:MM:SS UTC] [LEVEL] [GWY] [Module] {msg="...", data={...}}
 */
export function gwLog(
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal',
  module: string,
  message: string,
  context?: Record<string, any>
) {
  const timestamp = new Date().toISOString().replace('T', ' ').replace('Z', ' UTC');
  const levelUpper = level.toUpperCase();

  // Couleur selon le niveau
  let levelColor = colors.green;
  if (level === 'trace') levelColor = colors.gray;
  else if (level === 'debug') levelColor = colors.cyan;
  else if (level === 'info') levelColor = colors.green;
  else if (level === 'warn') levelColor = colors.yellow;
  else if (level === 'error') levelColor = colors.red;
  else if (level === 'fatal') levelColor = colors.magenta;

  // Format: {msg="...", data={...}}
  let output = `{msg="${message}"`;
  if (context && Object.keys(context).length > 0) {
    output += `, data=${JSON.stringify(context)}`;
  }
  output += '}';

  console.log(`[${timestamp}] ${levelColor}[${levelUpper}]${colors.reset} [GWY] [${module}] ${output}`);
}

/**
 * Export default logger
 */
export default enhancedLogger;

/**
 * Backwards compatibility: expose logger methods directly
 */
export const { trace, debug, info, warn, error, fatal } = enhancedLogger;
