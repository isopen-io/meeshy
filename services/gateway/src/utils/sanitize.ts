/**
 * Security Sanitization Utility
 *
 * Provides comprehensive input sanitization to prevent:
 * - XSS (Cross-Site Scripting)
 * - HTML Injection
 * - Script Injection
 * - NoSQL Injection
 *
 * @module sanitize
 */

import DOMPurify from 'isomorphic-dompurify';
import { NotificationTypeEnum } from '@meeshy/shared';
import { unescapeSerializedText } from './serialized-text';

/**
 * Au-delà de ce nombre de balises ouvrantes, ce n'est plus un texte mais du
 * balisage. DOMPurify recopie les enfants de chaque balise retirée : son coût
 * est le carré de l'imbrication, dans le processus qui sert tout le monde.
 */
const MAX_TAG_OPENINGS = 50;

function hasHeavyMarkup(text: string): boolean {
  const opening = /<[a-z/!?]/gi;
  for (let found = 0; opening.test(text); ) {
    found += 1;
    if (found > MAX_TAG_OPENINGS) return true;
  }
  return false;
}

/**
 * Retire d'abord, en temps linéaire, les balises d'un texte qui en est rempli.
 * DOMPurify passe toujours derrière : la garantie ne change pas. Un `<` qui
 * n'ouvre pas de balise (« a < b », « <3 ») n'est ni compté ni retiré.
 */
function lightened(text: string): string {
  if (!hasHeavyMarkup(text)) return text;
  const withoutTags = text.replace(/<[a-z/!?][^<>]*>/gi, '');
  return hasHeavyMarkup(withoutTags) ? withoutTags.replace(/<(?=[<a-z/!?])/gi, '') : withoutTags;
}

export class SecuritySanitizer {
  /**
   * Single source of truth for the dangerous object keys `sanitizeJSON` drops.
   *
   * Blocks, under one threat model:
   * - `$`-prefixed keys → MongoDB query operators ($ne, $gt, $where, …)
   * - `__`-prefixed keys → prototype-pollution vectors, incl. `__proto__`
   * - `constructor` / `prototype` → prototype-pollution vectors
   *
   * Note: values parsed via `JSON.parse` (Fastify request bodies) expose an
   * OWN enumerable `__proto__` key. Copying it with `target[key] = value`
   * mutates the target's prototype, so the injected object escapes
   * sanitization via the prototype chain. This guard drops it before copy.
   *
   * @param key - Object key to evaluate
   * @returns true if the key must be dropped
   */
  private static isDangerousKey(key: string): boolean {
    return (
      key.startsWith('__') ||
      key.startsWith('$') ||
      key === 'constructor' ||
      key === 'prototype'
    );
  }

  /**
   * Sanitize plain text content - strips ALL HTML tags and dangerous characters
   * Use for: notification titles, content, message previews, usernames
   *
   * @param input - Raw user input
   * @returns Sanitized safe text
   */
  static sanitizeText(input: string | null | undefined): string {
    if (!input) return '';

    // Strip ALL HTML tags and attributes using DOMPurify
    const sanitized = DOMPurify.sanitize(lightened(input), {
      ALLOWED_TAGS: [],        // No HTML allowed
      ALLOWED_ATTR: [],        // No attributes allowed
      KEEP_CONTENT: true,      // Keep text content
      RETURN_DOM: false,
      RETURN_DOM_FRAGMENT: false,
      FORCE_BODY: false
    });

    // Additional protection: remove zero-width characters and control chars.
    // Strip only the truly-invisible zero-width space (U+200B) and BOM/ZWNBSP
    // (U+FEFF). Do NOT strip ZWNJ (U+200C) or ZWJ (U+200D): they are
    // semantically significant \u2014 ZWJ joins emoji sequences (family, flags,
    // profession emoji), ZWNJ is orthographically required in Persian/Farsi,
    // and both drive conjunct formation in Indic scripts. Stripping them here
    // would persist corrupted names/community content to the database.
    return sanitized
      .replace(/[\u200B\uFEFF]/g, '') // Zero-width space + BOM only (invisible)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '') // Control chars (keep \t \n \r)
      .replace(/[\uFFF9-\uFFFB]/g, '') // Interlinear annotation chars
      .trim();
  }

  /**
   * Un texte SIMPLE tel qu'écrit (#16786) : balises retirées comme par `sanitizeText`, mais sans les entités que la
   * sérialisation HTML de DOMPurify ajoute (« A & B » sort « A & B », jamais « A &amp; B »). À employer pour un texte
   * que les clients rendent en TEXTE (nom et description d'une communauté), jamais pour un texte qu'un gabarit
   * HTML interpole : celui-là s'échappe au rendu (`escapeHtml`). DOMPurify rend une entrée sans `<` telle quelle et
   * ne sérialise que les autres : seules celles-là sont décodées, si bien qu'un « &amp; » tapé reste « &amp; ».
   */
  static sanitizePlainText(input: string | null | undefined): string {
    const sanitized = this.sanitizeText(input);
    return input?.includes('<') ? unescapeSerializedText(sanitized) : sanitized;
  }

  /**
   * Sanitize JSON data object - removes dangerous properties and nested HTML
   * Use for: notification data field, metadata objects
   *
   * @param input - JSON object with potential unsafe data
   * @returns Sanitized object
   */
  static sanitizeJSON(input: any): any {
    if (typeof input !== 'object' || input === null) {
      if (typeof input === 'string') {
        return this.sanitizeText(input);
      }
      return input;
    }

    if (Array.isArray(input)) {
      return input.map(item => this.sanitizeJSON(item));
    }

    const sanitized: any = {};

    for (const [key, value] of Object.entries(input)) {
      // Block dangerous keys (MongoDB operators, prototype pollution)
      if (this.isDangerousKey(key)) {
        continue;
      }

      // Recursively sanitize nested objects
      if (typeof value === 'string') {
        sanitized[key] = this.sanitizeText(value);
      } else if (typeof value === 'object' && value !== null) {
        sanitized[key] = this.sanitizeJSON(value);
      } else {
        sanitized[key] = value;
      }
    }

    return sanitized;
  }

  /**
   * Validate and sanitize URLs - only allows safe protocols
   * Use for: senderAvatar, file URLs, external links
   *
   * @param input - URL string
   * @returns Sanitized URL or null if invalid/dangerous
   */
  static sanitizeURL(input: string | null | undefined): string | null {
    if (!input) return null;

    try {
      const url = new URL(input);

      // Only allow safe protocols
      const allowedProtocols = ['http:', 'https:', 'mailto:', 'tel:'];
      if (!allowedProtocols.includes(url.protocol)) {
        return null;
      }

      // Block javascript: protocol explicitly (paranoid check)
      if (url.protocol.toLowerCase().includes('javascript')) {
        return null;
      }

      // Block data: URLs (can contain XSS)
      if (url.protocol === 'data:') {
        return null;
      }

      return url.toString();
    } catch (error) {
      // Invalid URL format
      return null;
    }
  }

  /**
   * Sanitize une référence média qui peut être une URL ABSOLUE **ou** un chemin
   * d'API RELATIF (`/uploads/avatar.png`).
   *
   * `sanitizeURL` rend `null` pour DEUX raisons opposées : l'entrée est
   * DANGEREUSE (protocole hors liste blanche, `javascript:`, `data:`), ou elle
   * n'est pas une URL absolue du tout — un chemin relatif, parfaitement
   * légitime. Replier sur l'entrée pour sauver le second cas restitue AUSSI le
   * premier : c'est exactement ce que faisait `NotificationService` (#7157),
   * où la sanitisation ne laissait passer que ce qu'elle devait bloquer.
   *
   * Les deux cas sont distingués ici, et à un seul endroit.
   *
   * @param input - URL absolue ou chemin relatif
   * @returns la valeur sûre, ou `null` si elle doit être abandonnée
   */
  static sanitizeURLOrPath(input: string | null | undefined): string | null {
    if (!input) return null;

    const absolue = SecuritySanitizer.sanitizeURL(input);
    if (absolue !== null) return absolue;

    // Un chemin est « relatif » s'il RESTE sur son origine une fois résolu —
    // pas s'il commence par `/`. Tester le préfixe laisse passer ce que
    // l'analyseur d'URL normalise ensuite vers un AUTRE hôte :
    //   `//evil.com/x`   → https://evil.com/x   (protocol-relative)
    //   `/\\evil.com/x`   → https://evil.com/x   (l'antislash vaut une barre)
    //   `/\t/evil.com`    → https://evil.com/    (les blancs sont supprimés)
    // Les deux derniers commencent bien par un seul `/`. C'est donc
    // l'analyseur qui doit trancher, jamais une comparaison de préfixe.
    try {
      const resolue = new URL(input, SecuritySanitizer.ORIGINE_SENTINELLE);
      return resolue.origin === SecuritySanitizer.ORIGINE_SENTINELLE ? input : null;
    } catch {
      return null;
    }
  }

  /**
   * Origine jetable contre laquelle un chemin d'API est résolu pour vérifier
   * qu'il ne s'échappe pas. `.invalid` est réservé par la RFC 2606 : ce nom ne
   * peut désigner aucun hôte réel.
   */
  private static readonly ORIGINE_SENTINELLE = 'https://chemin-relatif.invalid';

  /**
   * Sanitize username/identifier - only alphanumeric, underscore, hyphen
   * Use for: usernames, conversation identifiers
   *
   * @param input - Username string
   * @returns Sanitized username
   */
  static sanitizeUsername(input: string | null | undefined): string {
    if (!input) return '';

    // Only allow alphanumeric, underscore, hyphen, and period
    return input
      .replace(/[^a-zA-Z0-9_.-]/g, '')
      .substring(0, 50) // Max 50 chars
      .trim();
  }

  /**
   * Truncate string safely to max length
   * Use for: limiting content length
   *
   * @param input - String to truncate
   * @param maxLength - Maximum length
   * @returns Truncated string with ellipsis if needed
   */
  static truncate(input: string, maxLength: number): string {
    if (!input || input.length <= maxLength) {
      return input;
    }

    // A cut on a UTF-16 code-unit boundary can split a surrogate pair (any
    // non-BMP character: emoji, CJK extensions, symbols), leaving a lone high
    // surrogate that renders as `�`. Back off one unit so a whole code
    // point is never severed. ASCII/BMP cuts are unaffected.
    const lastCharCode = input.charCodeAt(maxLength - 1);
    const isHighSurrogate = lastCharCode >= 0xd800 && lastCharCode <= 0xdbff;
    const end = isHighSurrogate ? maxLength - 1 : maxLength;

    return input.substring(0, end).trim() + '...';
  }

  /**
   * Validate notification type against whitelist
   *
   * @param type - Notification type string
   * @returns true if valid, false otherwise
   */
  static isValidNotificationType(type: string): boolean {
    return Object.values(NotificationTypeEnum).includes(type as NotificationTypeEnum);
  }

  /**
   * Validate notification priority against whitelist
   *
   * @param priority - Priority string
   * @returns true if valid, false otherwise
   */
  static isValidPriority(priority: string): boolean {
    const validPriorities = ['low', 'normal', 'high', 'urgent'];
    return validPriorities.includes(priority);
  }
}

/**
 * Helper function to escape HTML entities
 */
export function escapeHtml(unsafe: string): string {
  return unsafe
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
