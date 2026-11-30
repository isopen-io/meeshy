import { useEffect, useRef, useState } from 'react';

import { burnSideOf } from '../ephemeral-burn-front';
import { destructionWindowMs } from '../ephemeral-destruction';
import { prefersReducedMotion } from '../reduced-motion';

import { createBurnRenderer, type BurnCanvas, type BurnOverhang } from './renderer';
import { startEphemeralBurn, type BurnEnv } from './runner';
import { domBubbleMeasure, paintBubblePlan, planBubblePaint } from './snapshot';
import { browserBurnWindSource } from './wind';

/**
 * LA COUCHE DE COMBUSTION D'UNE RANGÉE (#17941) — un `<canvas>` posé sur le
 * nœud de rangée en destruction (`thread-modes.tsx`), qui DÉBORDE la bulle de
 * 48 px en haut et 24 px sur les côtés pour que flammes et étincelles en
 * sortent sans toucher la mise en page.
 *
 * Quand WebGL2 peint, la rangée reçoit `data-burn-gpu` : la feuille cache son
 * contenu DOM et tait les pseudo-flammes du repli ; le repli de la hauteur
 * (les cendres) continue, lui, sur la rangée. Sans WebGL2, le canvas reste
 * caché et les keyframes CSS jouent ; sous « Réduire les animations », le
 * fondu. Le démontage — la minuterie de retrait — arrête la boucle et libère
 * le contexte. DÉCORATIF (`aria-hidden`) : l'issue se lit déjà dans la région
 * vivante du fil.
 */

const OVERHANG: BurnOverhang = { left: 24, top: 48, right: 24, bottom: 0 };
const MAX_PIXEL_RATIO = 2;

type Props = {
  readonly isMine: boolean;
  /** Pour les témoins : remplace l'environnement du navigateur. */
  readonly createEnv?: (host: HTMLElement, canvas: HTMLCanvasElement) => BurnEnv;
};

const isRtl = (): boolean => document.documentElement.dir === 'rtl';

function snapshotRenderer(host: HTMLElement, canvas: HTMLCanvasElement): ReturnType<BurnEnv['createRenderer']> {
  const rect = host.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  const ratio = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
  const width = rect.width + OVERHANG.left + OVERHANG.right;
  const height = rect.height + OVERHANG.top + OVERHANG.bottom;
  const texture = document.createElement('canvas');
  texture.width = Math.max(1, Math.round(width * ratio));
  texture.height = Math.max(1, Math.round(height * ratio));
  const ctx = texture.getContext('2d');
  if (ctx === null) return null;
  paintBubblePlan(ctx, planBubblePaint(host, domBubbleMeasure, { skip: canvas }), { ratio, offsetX: OVERHANG.left, offsetY: OVERHANG.top });
  const target: BurnCanvas = canvas;
  const renderer = createBurnRenderer(target, texture, { width, height, ratio, overhang: OVERHANG, seed: Math.random() });
  texture.width = 0;
  texture.height = 0;
  if (renderer === null) return null;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  return renderer;
}

function browserEnv(host: HTMLElement, canvas: HTMLCanvasElement): BurnEnv {
  const wind = browserBurnWindSource();
  return {
    reducedMotion: prefersReducedMotion(),
    createRenderer: () => {
      try {
        return snapshotRenderer(host, canvas);
      } catch {
        return null;
      }
    },
    raf: (callback) => window.requestAnimationFrame(callback),
    cancelRaf: (id) => window.cancelAnimationFrame(id),
    observeVisibility: (onChange) => {
      if (typeof IntersectionObserver === 'undefined') return () => undefined;
      const observer = new IntersectionObserver((entries) => {
        const latest = entries.at(-1);
        if (latest !== undefined) onChange(latest.isIntersecting);
      });
      observer.observe(host);
      return () => observer.disconnect();
    },
    observeWind: (onRaw) => wind.observe(onRaw),
    lastWind: () => wind.last(),
  };
}

export function EphemeralBurnLayer({ isMine, createEnv = browserEnv }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [gpu, setGpu] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = canvas?.parentElement;
    if (canvas === null || canvas === undefined || host === null || host === undefined) return undefined;
    const controller = startEphemeralBurn({ side: burnSideOf({ isMine, rtl: isRtl() }), durationMs: destructionWindowMs() }, createEnv(host, canvas));
    const painting = controller.backend === 'webgl2';
    if (painting) host.setAttribute('data-burn-gpu', '');
    setGpu(painting);
    return () => {
      controller.dispose();
      host.removeAttribute('data-burn-gpu');
    };
  }, [isMine, createEnv]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="ephemeral-burn-layer"
      hidden={!gpu}
      style={{ position: 'absolute', left: `-${OVERHANG.left}px`, top: `-${OVERHANG.top}px`, pointerEvents: 'none' }}
    />
  );
}
