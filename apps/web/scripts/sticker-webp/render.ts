/**
 * LE RENDU D'UN DESSIN DU CATALOGUE EN WEBP (#23144, #23145) — d'un SVG posé
 * sur la scène du navigateur (`stage.ts`) à un fichier que le juge de la
 * décision admet, et qui montre ce que le navigateur a rendu :
 *
 * 1. la POSE DE REPOS, celle de « Réduire les animations », est prise d'abord ;
 * 2. le RYTHME est lu dans le document, et chaque marche de l'échelle
 *    (`LadderStep`) en tire un plan (`plan.ts`) : les instants de la boucle à
 *    sa cadence ;
 * 3. chaque instant est pris en image. Des images toutes identiques font une
 *    image FIXE : un WebP n'est animé que si le dessin bouge à l'œil, jamais
 *    parce que son style déclare une animation ;
 * 4. la boucle tourne pour commencer sur l'image la plus proche du repos, ou
 *    sur la plus pleine quand le repos ne montre pas le dessin
 *    (`restReference`) : la première image est celle que voit qui ne lit pas
 *    l'animation ;
 * 5. l'encodage passe le juge à la première marche assez légère (`fitLadder`),
 *    puis le fichier est DÉCODÉ et confronté, instant par instant, aux images
 *    rendues (`verify.ts`) : son écart est rendu avec lui.
 */
import { decodeStickerWebp, encodeStickerWebp, fitLadder, pngPixels, type LadderStep } from './encode';
import { imageDistance, restReference, sameImages } from './pixels';
import { planWebp, restTurn, rotatePlan, type WebpPlan } from './plan';
import type { SvgStage } from './stage';
import { timelineGap, type TimedFrames, type TimelineGap } from './verify';

import type { StickerWebpRefusal } from '@meeshy/shared/utils/sticker-webp-format';

export type RenderOptions = {
  readonly size: number;
  /** Les marches essayées dans l'ordre, de la plus fidèle à la plus légère. */
  readonly ladder: readonly LadderStep[];
  /** Le plafond d'une boucle sans couture (`plan.ts`, `loopOf`). */
  readonly maxLoopMs: number;
};

export type RenderedWebp =
  | {
      readonly ok: true;
      readonly bytes: Uint8Array;
      /** Le nombre d'images du fichier, après la fusion de celles qui se suivent identiques. */
      readonly frames: number;
      readonly animated: boolean;
      /** La marche de l'échelle qui a tenu. */
      readonly step: number;
      readonly plan: WebpPlan;
      /** Les images rendues par le navigateur, à leur durée : ce que le fichier doit montrer. */
      readonly rendered: TimedFrames;
      readonly gap: TimelineGap;
    }
  | { readonly ok: false; readonly step: number; readonly refusals: readonly StickerWebpRefusal[] };

type Take = { readonly plan: WebpPlan; readonly frames: readonly Uint8Array[] };

/** Les images d'un plan, prises une à une : la scène n'a qu'une page, et chaque instant l'arrête. */
async function shoot(stage: SvgStage, times: readonly number[], size: number): Promise<readonly Uint8Array[]> {
  const frames: Uint8Array[] = [];
  for (const ms of times) frames.push(await pngPixels(await stage.at(ms), size));
  return frames;
}

const rotated = <T>(values: readonly T[], turn: number): readonly T[] => [...values.slice(turn), ...values.slice(0, turn)];

/** Le plan d'une marche, ses images prises, ramené à une image fixe si rien ne bouge, tourné sur le repos sinon. */
async function take(stage: SvgStage, planned: WebpPlan, rest: Uint8Array, size: number): Promise<Take> {
  const frames = await shoot(stage, planned.times, size);
  const [first] = frames;
  if (first === undefined) throw new Error('rendu WebP : un plan sans image');
  if (frames.length === 1 || sameImages(frames)) return { plan: { ...planned, loopMs: 0, seam: false, times: planned.times.slice(0, 1), delays: [0] }, frames: [first] };
  const reference = restReference(rest, frames);
  const turn = restTurn(frames.map((frame) => imageDistance(frame, reference)));
  return { plan: rotatePlan(planned, turn), frames: rotated(frames, turn) };
}

export async function renderWebp(stage: SvgStage, svg: string, o: RenderOptions): Promise<RenderedWebp> {
  await stage.show(svg, { still: true });
  const rest = await pngPixels(await stage.at(0), o.size);
  await stage.show(svg);
  const rhythm = await stage.rhythm();
  const takes: Take[] = [];
  const fitted = await fitLadder(o.ladder, async (step) => {
    const shot = await take(stage, planWebp(rhythm, { fps: step.fps, maxLoopMs: o.maxLoopMs }), rest, o.size);
    takes.push(shot);
    return encodeStickerWebp({ frames: shot.frames, delays: shot.plan.delays, size: o.size, quality: step.quality });
  });
  if (!fitted.ok) return fitted;
  /* `fitLadder` s'arrête à la première marche admise : la dernière prise est celle du fichier. */
  const chosen = takes.at(-1);
  if (chosen === undefined) throw new Error('rendu WebP : une marche admise sans prise');
  const rendered: TimedFrames = { frames: chosen.frames, delays: chosen.plan.delays };
  const gap = timelineGap(rendered, await decodeStickerWebp(fitted.bytes, o.size), o.size);
  return { ok: true, bytes: fitted.bytes, frames: fitted.image.frames, animated: fitted.image.animated, step: fitted.step, plan: chosen.plan, rendered, gap };
}
