import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { CanvasV3Schema } from '@meeshy/shared/types/canvas-v3';
import { productionStickerRefAdmissionDeps } from '../../services/messaging/messageStickerRefSend';
import { admitCanvasStickerRefs, recordCanvasStickerCitations } from '../../services/posts/canvasStickerRefs';
import { isCanvasV3, unclaimedCanvasMediaIds } from '../../services/posts/storyEffectsV3';
import { getAppStoreUrl, getAppVersionFloor } from '../../utils/appVersion';
import { sendBadRequest, sendUpgradeRequired } from '../../utils/response';
import { issuesServies } from '../../utils/zod-issue-schema';

/**
 * Les gardes d'ÉCRITURE d'un canevas de publication (`storyEffects`), partagées par la création et
 * l'édition d'un post. Sorties de `core.ts` pour qu'il tienne son budget de taille (#23142).
 *
 * Chacune rend `true` quand la réponse est partie (l'appelant sort).
 */

export function rejectNonV3StoryEffects(
  request: FastifyRequest,
  reply: FastifyReply,
  storyEffects: unknown
): boolean {
  if (process.env.CANVAS_V3_WRITE_STRICT !== '1') return false;
  if (storyEffects == null) return false;
  if (!isCanvasV3(storyEffects)) {
    const platformHeader = request.headers['x-app-platform'];
    sendUpgradeRequired(reply, 'Story format outdated - update the app', {
      details: {
        minVersion: getAppVersionFloor(),
        storeUrl: getAppStoreUrl(typeof platformHeader === 'string' ? platformHeader : undefined),
      },
    });
    return true;
  }
  const parsedCanvas = CanvasV3Schema.safeParse(storyEffects);
  if (!parsedCanvas.success) {
    // La borne est ICI : `issuesServies` ne tronque pas — elle NORMALISE la
    // forme (site unique #4487). Cinq issues suffisent à se corriger, et un
    // canvas cassé peut en rendre des dizaines sur un écran verrouillé.
    sendBadRequest(reply, 'Invalid canvas', {
      code: 'CANVAS_INVALID',
      details: { issues: issuesServies(parsedCanvas.error.issues.slice(0, 5)) },
    });
    return true;
  }
  return false;
}

/**
 * Claim des stickers posés (spec O8, tâche A7) — même drapeau que l'écriture
 * stricte. Un objet `sticker`/`media` du canvas v3 qui référence un média par
 * id (`payload.mediaId`/`payload.postMediaId`) doit appartenir à
 * `body.mediaIds` : c'est ce qui l'expose au claim de propriété réel —
 * `claimableMediaWhere` dans PostService, jamais dupliqué ici. Création
 * uniquement : à l'édition, le canvas référence légitimement des médias déjà
 * attachés au post (hors de `body.mediaIds` par contrat tri-état).
 * Rend `true` si le 400 est parti (l'appelant sort).
 */
export function rejectUnclaimedCanvasMedia(
  reply: FastifyReply,
  storyEffects: unknown,
  mediaIds: readonly string[] | undefined
): boolean {
  if (process.env.CANVAS_V3_WRITE_STRICT !== '1') return false;
  const unclaimed = unclaimedCanvasMediaIds(storyEffects, mediaIds ?? []);
  if (unclaimed.length === 0) return false;
  sendBadRequest(reply, 'Canvas references media outside the claimed set', {
    code: 'MEDIA_NOT_CLAIMED',
    details: { mediaIds: unclaimed },
  });
  return true;
}

/** Ce que l'admission des stickers d'un canevas laisse à la route : le canevas à écrire, et la citation à ranger. */
export type CanvasStickerWrite = {
  /** `{ storyEffects }` réécrit, ou `{}` quand la requête n'en porte pas. */
  readonly fields: { readonly storyEffects?: Record<string, unknown> };
  /** Range les citations des stickers de bibliothèque, une fois la publication écrite. */
  readonly record: (postId: string) => Promise<void>;
};

/**
 * #23142 — les stickers par référence posés sur une scène, admis par la porte des messages
 * (`admitCanvasStickerRefs`). Rend `null` quand le refus est parti.
 */
export async function admitCanvasStickerRefsOrRefuse(
  reply: FastifyReply,
  prisma: PrismaClient,
  input: { readonly storyEffects: unknown; readonly authorId: string },
): Promise<CanvasStickerWrite | null> {
  if (input.storyEffects === undefined || input.storyEffects === null) return { fields: {}, record: async () => undefined };
  const admission = await admitCanvasStickerRefs(() => productionStickerRefAdmissionDeps(prisma), input);
  if (admission.kind === 'refused') {
    sendBadRequest(reply, admission.message, { code: admission.code });
    return null;
  }
  const { citations } = admission;
  return {
    fields: { storyEffects: admission.storyEffects as Record<string, unknown> },
    record: (postId) => (citations.length === 0 ? Promise.resolve() : recordCanvasStickerCitations(prisma, citations, postId)),
  };
}
