import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { imageTargetOf, MAX_HTML_BYTES, MAX_IMAGE_BYTES } from '../linkPreview/LinkPreviewService';
import { decodeHtml, extractPageMetadata } from '../linkPreview/openGraph';
import { webUrlOf } from '../linkPreview/publicTarget';
import { createSafeFetch, type SafeFetch, type SafeFetchResult } from '../linkPreview/safeFetch';

const logger = enhancedLogger.child({ module: 'AgentIllustration' });

/**
 * L'image qui accompagne un sujet lancé par l'agent (#6192).
 *
 * L'agent ne transporte qu'une URL d'article (la page citée par sa recherche
 * web) ; c'est ICI, côté passerelle, que l'image Open Graph est résolue puis
 * téléchargée. L'adresse vient d'un modèle, donc d'internet : elle passe par le
 * même lecteur que l'aperçu des liens (`linkPreview/safeFetch.ts`, #26090),
 * qui juge chaque saut, épingle la connexion et borne ce qu'il lit. Tout refus
 * rend `null` : le message part en texte, jamais bloqué.
 */
export type ResolvedIllustration = {
  buffer: Buffer;
  mimeType: string;
  filename: string;
  sourceUrl: string;
  imageUrl: string;
};

const TIMEOUT_MS = 8_000;

const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const isImage = (contentType: string): boolean => Object.hasOwn(IMAGE_EXTENSIONS, contentType);
const typeOf = ({ contentType }: SafeFetchResult): string => contentType.split(';')[0].trim().toLowerCase();

function filenameFor(imageUrl: URL, mimeType: string): string {
  const extension = IMAGE_EXTENSIONS[mimeType];
  const lastSegment = decodeURIComponent(imageUrl.pathname.split('/').filter(Boolean).pop() ?? '');
  const base = lastSegment
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'article'}.${extension}`;
}

function illustrationOf(read: SafeFetchResult | null, sourceUrl: string): ResolvedIllustration | null {
  if (read === null || read.body.length === 0 || read.body.length > MAX_IMAGE_BYTES) return null;
  const mimeType = typeOf(read);
  return { buffer: read.body, mimeType, filename: filenameFor(read.url, mimeType), sourceUrl, imageUrl: read.url.href };
}

async function readIllustration(sourceUrl: string, safeFetch: SafeFetch): Promise<ResolvedIllustration | null> {
  const source = webUrlOf(sourceUrl);
  if (source === null) return null;
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  // Un octet de plus que la limite : une image coupée se reconnaît et se refuse.
  const page = await safeFetch({
    url: source,
    accept: 'text/html, application/xhtml+xml, image/*;q=0.9',
    isAcceptedType: (type) => isImage(type) || type.includes('html'),
    maxBytes: MAX_IMAGE_BYTES + 1,
    overflow: 'truncate',
    signal,
  });
  if (page === null) return null;
  if (isImage(typeOf(page))) return illustrationOf(page, sourceUrl);

  const { imageUrl } = extractPageMetadata(decodeHtml(page.body.subarray(0, MAX_HTML_BYTES), page.contentType));
  const target = imageUrl === null ? null : imageTargetOf(imageUrl, page.url);
  if (target === null) return null;
  return illustrationOf(
    await safeFetch({ url: target, accept: 'image/*', isAcceptedType: isImage, maxBytes: MAX_IMAGE_BYTES, overflow: 'refuse', signal }),
    sourceUrl,
  );
}

export async function resolveAgentIllustration(
  { sourceUrl, safeFetch = createSafeFetch() }: { sourceUrl: string; safeFetch?: SafeFetch },
): Promise<ResolvedIllustration | null> {
  try {
    return await readIllustration(sourceUrl, safeFetch);
  } catch (error) {
    logger.warn('Illustration non résolue', { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
