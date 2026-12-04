/**
 * LA TRACE D'UN ENREGISTREMENT QUI DÉPASSE SON PLAFOND (#21184).
 *
 * La passerelle ne refuse jamais : elle journalise et compte, sans nom de
 * fichier, sans contenu, sans identifiant d'utilisateur.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { Registry } from 'prom-client';
import { traceCaptureOverLimit, captureClientFacts, type CaptureOverLimitSink, type TracedPiece } from '../captureOverLimit';
import { captureOverLimitMetrics } from '../../metrics/captureOverLimitMetrics';

const ios = { platform: 'ios', appVersion: '2.4.1' };

const sinkSpy = () => {
  const warn = jest.fn();
  const count = jest.fn();
  return { sink: { warn, count } as CaptureOverLimitSink, warn, count };
};

describe('traceCaptureOverLimit', () => {
  it('trace un vocal de 80 s déclaré voice, sans nom de fichier ni contenu', () => {
    const { sink, warn, count } = sinkSpy();
    // `originalName` n'existe pas sur `TracedPiece` — il PROUVE que
    // `traceCaptureOverLimit` ne lit que les champs déclarés, jamais un
    // nom de fichier qu'un appelant réel lui passerait à côté.
    const piece: TracedPiece & { originalName: string } = {
      mimeType: 'audio/mp4', audioKind: 'voice', origin: 'captured', duration: 80_000, originalName: 'secret.m4a',
    };
    const traced = traceCaptureOverLimit(piece, ios, sink);
    expect(traced).toBe(true);
    expect(warn).toHaveBeenCalledWith('capture_over_limit', {
      platform: 'ios', appVersion: '2.4.1', kind: 'voice', durationMs: 80_000, limitMs: 75_000,
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
    expect(count).toHaveBeenCalledWith({ platform: 'ios', kind: 'voice' });
  });

  it('trace une vidéo capturée de 301 s', () => {
    const { sink, count } = sinkSpy();
    expect(traceCaptureOverLimit({ mimeType: 'video/mp4', audioKind: null, origin: 'captured', duration: 301_001 }, ios, sink)).toBe(true);
    expect(count).toHaveBeenCalledWith({ platform: 'ios', kind: 'captured_video' });
  });

  it('ne trace ni un fichier audio de 2 h, ni une vidéo importée, ni un vocal dans la marge', () => {
    const { sink, warn } = sinkSpy();
    expect(traceCaptureOverLimit({ mimeType: 'audio/mp4', audioKind: 'file', origin: 'imported', duration: 7_200_000 }, ios, sink)).toBe(false);
    expect(traceCaptureOverLimit({ mimeType: 'video/mp4', audioKind: null, origin: 'imported', duration: 7_200_000 }, ios, sink)).toBe(false);
    expect(traceCaptureOverLimit({ mimeType: 'audio/mp4', audioKind: 'voice', origin: 'captured', duration: 76_000 }, ios, sink)).toBe(false);
    expect(traceCaptureOverLimit({ mimeType: 'audio/mp4', audioKind: 'voice', origin: 'captured', duration: null }, ios, sink)).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('traceCaptureOverLimit ne casse jamais un envoi', () => {
  it('ignore une pièce incomplète ou un puits qui lève', () => {
    const { sink } = sinkSpy();
    expect(traceCaptureOverLimit({ id: 'att-1' } as never, ios, sink)).toBe(false);
    const throwing: CaptureOverLimitSink = { warn: () => { throw new Error('boom'); }, count: () => undefined };
    expect(traceCaptureOverLimit({ mimeType: 'audio/mp4', audioKind: 'voice', origin: 'captured', duration: 90_000 }, ios, throwing)).toBe(false);
  });
});

describe('captureClientFacts', () => {
  it('lit x-meeshy-* d’abord, x-app-* ensuite, sur un objet ou un Headers', () => {
    expect(captureClientFacts({ 'x-meeshy-platform': 'android', 'x-app-platform': 'ios', 'x-app-version': '1.0' }))
      .toEqual({ platform: 'android', appVersion: '1.0' });
    expect(captureClientFacts(new Headers({ 'x-app-platform': 'web', 'x-meeshy-version': '3.1' })))
      .toEqual({ platform: 'web', appVersion: '3.1' });
    expect(captureClientFacts(undefined)).toEqual({ platform: null, appVersion: null });
  });
});

describe('captureOverLimitMetrics', () => {
  it('compte meeshy_capture_over_limit_total par plateforme bornée et par nature, sans version', async () => {
    const registry = new Registry();
    const metrics = captureOverLimitMetrics({ registry });
    metrics.count({ platform: 'ios', kind: 'voice' });
    metrics.count({ platform: 'ma-plateforme-inventée', kind: 'voice' });
    metrics.count({ platform: null, kind: 'captured_video' });
    const body = await registry.metrics();
    expect(body).toContain('meeshy_capture_over_limit_total{platform="ios",kind="voice"} 1');
    expect(body).toContain('meeshy_capture_over_limit_total{platform="other",kind="voice"} 1');
    expect(body).toContain('meeshy_capture_over_limit_total{platform="other",kind="captured_video"} 1');
    expect(body).not.toContain('version');
  });
});
