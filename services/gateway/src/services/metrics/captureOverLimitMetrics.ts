/**
 * LES ENREGISTREMENTS QUI DÉPASSENT LEUR PLAFOND (#21184).
 *
 * `meeshy_capture_over_limit_total{platform,kind}` — servi sur le port interne
 * des mesures (`metricsServer.ts`). Étiquettes BORNÉES : la plateforme hors de
 * la liste connue vaut `other`, la version de l'application n'entre que dans
 * le journal, jamais dans une série.
 */
import { Counter, Registry } from 'prom-client';
import { processMediaStageMetrics } from './mediaStageMetrics';

export const CAPTURE_OVER_LIMIT_KINDS = ['voice', 'captured_video'] as const;
export type CaptureOverLimitKind = (typeof CAPTURE_OVER_LIMIT_KINDS)[number];

const KNOWN_PLATFORMS: ReadonlySet<string> = new Set(['ios', 'android', 'web']);

const boundedPlatform = (platform: string | null): string => {
  const normalized = platform?.trim().toLowerCase() ?? '';
  return KNOWN_PLATFORMS.has(normalized) ? normalized : 'other';
};

export type CaptureOverLimitMetrics = {
  readonly registry: Registry;
  readonly count: (labels: { readonly platform: string | null; readonly kind: CaptureOverLimitKind }) => void;
};

export function captureOverLimitMetrics(options: { readonly registry?: Registry } = {}): CaptureOverLimitMetrics {
  const registry = options.registry ?? new Registry();
  const counter = new Counter({
    name: 'meeshy_capture_over_limit_total',
    help: 'Enregistrements reçus au-delà de leur plafond de durée, par plateforme et par nature (#21184).',
    labelNames: ['platform', 'kind'] as const,
    registers: [registry],
  });
  return {
    registry,
    count: ({ platform, kind }) => counter.inc({ platform: boundedPlatform(platform), kind }),
  };
}

/** L'instance du processus, rangée dans le registre que le port interne sert déjà. */
export const processCaptureOverLimitMetrics = captureOverLimitMetrics({ registry: processMediaStageMetrics.registry });
