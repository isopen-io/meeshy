import { decodeHtmlEntities } from './htmlEntities';
import { windows1252Text } from './windows1252';

export const MAX_TITLE_LENGTH = 300;
export const MAX_DESCRIPTION_LENGTH = 600;
export const MAX_SITE_NAME_LENGTH = 100;

export type PageMetadata = {
  readonly title: string | null;
  readonly description: string | null;
  readonly siteName: string | null;
  readonly imageUrl: string | null;
};

type Attributes = ReadonlyMap<string, string>;
type HeadContent = { readonly metas: ReadonlyMap<string, string>; readonly title: string | null };

const RAW_TEXT_TAGS: ReadonlySet<string> = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'textarea']);
const META_CHARSET_WINDOW = 4096;

const asciiLower = (text: string): string => text.replace(/[A-Z]+/g, (run) => run.toLowerCase());
const isSpace = (char: string | undefined): boolean => char === ' ' || char === '\n' || char === '\t' || char === '\r' || char === '\f';
const isNameChar = (char: string | undefined): boolean => char !== undefined && /[a-z0-9:-]/.test(char);

const skipWhile = (text: string, from: number, matches: (char: string | undefined) => boolean): number => {
  let at = from;
  while (at < text.length && matches(text[at])) at += 1;
  return at;
};

/** Lit les attributs d'une balise à partir de `from` ; `end` est l'indice qui suit son `>`. */
function readAttributes(html: string, from: number): { readonly attributes: Attributes; readonly end: number } {
  const attributes = new Map<string, string>();
  let at = from;
  while (at < html.length) {
    at = skipWhile(html, at, (char) => isSpace(char) || char === '/');
    if (at >= html.length || html[at] === '>') break;
    const nameEnd = Math.max(at + 1, skipWhile(html, at, (char) => !isSpace(char) && char !== '=' && char !== '>' && char !== '/'));
    const name = asciiLower(html.slice(at, nameEnd));
    at = skipWhile(html, nameEnd, isSpace);
    if (html[at] !== '=') {
      if (!attributes.has(name)) attributes.set(name, '');
      continue;
    }
    at = skipWhile(html, at + 1, isSpace);
    const quote = html[at];
    const quoted = quote === '"' || quote === "'";
    const start = quoted ? at + 1 : at;
    const closing = quoted ? html.indexOf(quote, start) : skipWhile(html, start, (char) => !isSpace(char) && char !== '>');
    const valueEnd = closing === -1 ? html.length : closing;
    if (!attributes.has(name)) attributes.set(name, html.slice(start, valueEnd));
    at = quoted ? valueEnd + 1 : valueEnd;
  }
  return { attributes, end: Math.min(at + 1, html.length) };
}

/**
 * Un parcours linéaire de l'en-tête, sans expression à retour arrière : chaque
 * caractère est lu un nombre borné de fois. Commentaires, scripts et styles sont
 * sautés, donc une balise écrite dedans n'est pas lue ; `<body>` clôt la lecture.
 */
function readHead(html: string): HeadContent {
  const lower = asciiLower(html);
  const metas = new Map<string, string>();
  let title: string | null = null;
  let at = 0;
  while (at < html.length) {
    const open = html.indexOf('<', at);
    if (open === -1) break;
    if (html.startsWith('<!--', open)) {
      const close = html.indexOf('-->', open + 4);
      if (close === -1) break;
      at = close + 3;
      continue;
    }
    const closing = html[open + 1] === '/';
    const nameStart = closing ? open + 2 : open + 1;
    const nameEnd = skipWhile(lower, nameStart, isNameChar);
    const name = lower.slice(nameStart, nameEnd);
    if (name === '') {
      at = open + 1;
      continue;
    }
    if ((closing && name === 'head') || (!closing && name === 'body')) break;
    const { attributes, end } = readAttributes(html, nameEnd);
    at = end;
    if (closing) continue;
    if (name === 'meta') {
      const key = asciiLower((attributes.get('property') ?? attributes.get('name') ?? '').trim());
      const content = attributes.get('content')?.trim() ?? '';
      if (key !== '' && content !== '' && !metas.has(key)) metas.set(key, content);
      continue;
    }
    if (name !== 'title' && !RAW_TEXT_TAGS.has(name)) continue;
    const close = lower.indexOf(`</${name}`, end);
    if (name === 'title') title ??= html.slice(end, close === -1 ? html.length : close);
    if (close === -1) break;
    at = close;
  }
  return { metas, title };
}

/** Contrôles, marques et isolats bidirectionnels, espaces nulles et étiquettes invisibles. ZWJ et ZWNJ restent. */
const INVISIBLE = /[\u0000-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]|[\u{e0000}-\u{e007f}]/gu;

export function cleanText(raw: string, maxLength: number): string | null {
  const text = decodeHtmlEntities(raw).replace(INVISIBLE, '').replace(/[\s\u0085]+/g, ' ').trim();
  if (text === '') return null;
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).replace(/[\ud800-\udbff]$/, '').trimEnd()}…`;
}

export function extractPageMetadata(html: string): PageMetadata {
  const { metas, title } = readHead(html);
  const first = (keys: readonly string[]): string => keys.map((key) => metas.get(key)).find((value) => value !== undefined) ?? '';
  const imageUrl = decodeHtmlEntities(
    first(['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']),
  ).trim();
  return {
    title: cleanText(first(['og:title', 'twitter:title']), MAX_TITLE_LENGTH) ?? cleanText(title ?? '', MAX_TITLE_LENGTH),
    description: cleanText(first(['og:description', 'twitter:description', 'description']), MAX_DESCRIPTION_LENGTH),
    siteName: cleanText(first(['og:site_name', 'application-name']), MAX_SITE_NAME_LENGTH),
    imageUrl: imageUrl === '' ? null : imageUrl,
  };
}

const charsetIn = (text: string): string | null => /charset\s{0,8}=\s{0,8}["']?([a-z0-9_:.-]{1,40})/i.exec(text)?.[1] ?? null;

const decoderFor = (label: string | null): TextDecoder | null => {
  if (label === null) return null;
  try {
    return new TextDecoder(label);
  } catch {
    return null;
  }
};

const bomCharset = (body: Buffer): string | null => {
  if (body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) return 'utf-8';
  if (body[0] === 0xfe && body[1] === 0xff) return 'utf-16be';
  if (body[0] === 0xff && body[1] === 0xfe) return 'utf-16le';
  return null;
};

export function decodeHtml(body: Buffer, contentType: string): string {
  const decoder =
    decoderFor(bomCharset(body)) ??
    decoderFor(charsetIn(contentType)) ??
    decoderFor(charsetIn(body.subarray(0, META_CHARSET_WINDOW).toString('latin1'))) ??
    new TextDecoder('utf-8');
  return decoder.encoding === 'windows-1252' ? windows1252Text(body.toString('latin1')) : decoder.decode(body);
}
