/**
 * LA LATENCE ET LES ERREURS HTTP, PAR ROUTE (#26468).
 *
 * `http_request_seconds{method,route,status_class}`, servie sur le port interne
 * des mesures (`metricsServer.ts`). `route` est le MODÈLE (`/conversations/:id`),
 * jamais l'adresse : aucun identifiant n'entre dans une série, et leur nombre
 * est celui des routes.
 */
import { Histogram, type Registry } from 'prom-client';
import { processMediaStageMetrics } from './mediaStageMetrics';
import { metricsServerConfig } from './metricsServer';

export type HttpObservation = {
  readonly method: string;
  /** Absent quand aucune route ne répond : toutes ces adresses partagent une série. */
  readonly route: string | undefined;
  readonly statusCode: number;
  readonly seconds: number;
};

export type HttpObserver = (observation: HttpObservation) => void;

const BUCKETS_SECONDS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 15];

export function httpMetrics({ registry }: { readonly registry: Registry }): { readonly registry: Registry; readonly observe: HttpObserver } {
  const latency = new Histogram({
    name: 'http_request_seconds',
    help: 'Durée des requêtes HTTP, par route et classe de réponse (#26468).',
    labelNames: ['method', 'route', 'status_class'] as const,
    buckets: BUCKETS_SECONDS,
    registers: [registry],
  });
  return {
    registry,
    observe: ({ method, route, statusCode, seconds }) =>
      latency.observe({ method, route: route ?? 'unmatched', status_class: `${Math.floor(statusCode / 100)}xx` }, seconds),
  };
}

/** La mesure du processus, dans le registre que sert le port interne. */
export const processHttpMetrics = httpMetrics({ registry: processMediaStageMetrics.registry });

/** Sans port de mesures ouvert, personne ne lirait ces séries : on n'observe pas. */
export const httpObserverFromEnv = (env: Readonly<Record<string, string | undefined>>): HttpObserver | undefined =>
  metricsServerConfig(env) === null ? undefined : processHttpMetrics.observe;
