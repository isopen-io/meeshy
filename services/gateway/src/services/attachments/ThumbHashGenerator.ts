import sharp from 'sharp'
import { rgbaToThumbHash } from 'thumbhash'
import ffmpeg from 'fluent-ffmpeg'
import { PassThrough } from 'stream'
import logger from '../../utils/logger.js'
import { withFfmpegPlace } from './ffmpeg-places'
import { MEDIA_INPUT_OPTIONS } from './media-input'

const FRAME_TIMEOUT_SECONDS = 30

export class ThumbHashGenerator {
  /**
   * Generate ThumbHash for any visual attachment.
   * Returns base64-encoded hash string (~33 chars) or null if not visual.
   *
   * Frontend-first strategy: if the client already computed and sent a thumbHash,
   * this function is not called. This is the backend fallback for:
   * - Forwarded messages
   * - Link previews
   * - Bot/webhook uploads
   * - Backfill of existing attachments
   */
  static async generate(filePath: string, mimeType: string): Promise<string | null> {
    try {
      if (mimeType.startsWith('image/')) {
        return await this.fromImage(filePath)
      }
      if (mimeType.startsWith('video/')) {
        return await this.fromVideo(filePath)
      }
      // PDF support requires pdf2pic + ghostscript — skip for now
      return null
    } catch (error) {
      logger.warn(`ThumbHash generation failed for ${mimeType}: ${(error as Error).message}`)
      return null
    }
  }

  /**
   * Image (JPEG, PNG, WebP, GIF first frame, HEIC, SVG)
   * ~6-15ms per image
   */
  private static async fromImage(filePath: string): Promise<string> {
    const { data, info } = await sharp(filePath, { animated: false })
      .resize(100, 100, { fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })

    const hash = rgbaToThumbHash(info.width, info.height, new Uint8Array(data))
    return Buffer.from(hash).toString('base64')
  }

  /**
   * Video (MP4, MOV, WebM) — extract frame at 0.5s
   * ~50-200ms per video (ffmpeg frame extraction dominates)
   */
  private static async fromVideo(filePath: string): Promise<string> {
    const frameBuffer = await this.extractVideoFrame(filePath)
    const { data, info } = await sharp(frameBuffer)
      .resize(100, 100, { fit: 'inside' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })

    const hash = rgbaToThumbHash(info.width, info.height, new Uint8Array(data))
    return Buffer.from(hash).toString('base64')
  }

  /** L'image à une demi-seconde (une intro noire est fréquente), sinon la première. */
  private static extractVideoFrame(videoPath: string): Promise<Buffer> {
    return this.frameAt(videoPath, 0.5).catch(() => this.frameAt(videoPath, 0))
  }

  /** Chaque commande écoute ses erreurs : un essai raté est un rejet, pour l'appelant seul. */
  private static frameAt(videoPath: string, seconds: number): Promise<Buffer> {
    return withFfmpegPlace(() => new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      const stream = new PassThrough()

      stream.on('data', (chunk: Buffer) => chunks.push(chunk))
      stream.on('end', () => (chunks.length > 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`no frame at ${seconds}s`))))
      stream.on('error', reject)

      ffmpeg(videoPath, { timeout: FRAME_TIMEOUT_SECONDS })
        .inputOptions([...MEDIA_INPUT_OPTIONS])
        .seekInput(seconds)
        .frames(1)
        .outputFormat('image2pipe')
        .outputOptions('-vcodec', 'png')
        .on('error', reject)
        .pipe(stream, { end: true })
    }))
  }
}
