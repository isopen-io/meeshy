/**
 * SQUELETTE (#21946) — la couche de grappe du limiteur socket.
 *
 * Posé muet exprès : il rend le ROUGE informatif (les témoins de partage
 * tombent sur le comportement d'aujourd'hui) au lieu d'une erreur de
 * compilation, qui ne dit rien de ce qu'on corrige.
 */
import type { Redis } from 'ioredis';
import type { RateLimitConfig } from './socket-rate-limiter';

export type ClusterWindowVerdict = { readonly allowed: boolean; readonly remaining: number };

export function socketRateWindowStart(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs;
}

export function socketRateWindowKey(id: string, windowStart: number): string {
  return `${id}:${windowStart}`;
}

export function setSocketRateLimitRedis(_redis: Redis | null): void {
  // squelette
}

export function resetSocketRateLimitCluster(): void {
  // squelette
}

export async function spendClusterWindow(
  _config: RateLimitConfig,
  _id: string,
  _windowStart: number
): Promise<ClusterWindowVerdict | null> {
  return null;
}

export async function peekClusterWindow(
  _config: RateLimitConfig,
  _id: string,
  _windowStart: number
): Promise<ClusterWindowVerdict | null> {
  return null;
}

export async function releaseClusterWindow(
  _config: RateLimitConfig,
  _id: string,
  _windowStart: number
): Promise<void> {
  // squelette
}

export async function resetClusterWindow(
  _config: RateLimitConfig,
  _id: string,
  _windowStart: number
): Promise<void> {
  // squelette
}
