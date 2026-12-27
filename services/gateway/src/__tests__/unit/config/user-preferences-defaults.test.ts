/**
 * user-preferences-defaults.ts — unit tests
 *
 * Covers the exported constants and key mappings.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import {
  CONVERSATION_PREFERENCES_DEFAULTS,
  COMMUNITY_PREFERENCES_DEFAULTS,
  PRIVACY_PREFERENCES_DEFAULTS,
  PRIVACY_KEY_MAPPING,
  PRIVACY_KEY_REVERSE_MAPPING,
} from '../../../config/user-preferences-defaults';

// ─── CONVERSATION_PREFERENCES_DEFAULTS ───────────────────────────────────────

describe('CONVERSATION_PREFERENCES_DEFAULTS', () => {
  it('has safe defaults: not pinned, not muted, empty tags', () => {
    expect(CONVERSATION_PREFERENCES_DEFAULTS.isPinned).toBe(false);
    expect(CONVERSATION_PREFERENCES_DEFAULTS.isMuted).toBe(false);
    expect(CONVERSATION_PREFERENCES_DEFAULTS.isArchived).toBe(false);
    expect(CONVERSATION_PREFERENCES_DEFAULTS.tags).toEqual([]);
    expect(CONVERSATION_PREFERENCES_DEFAULTS.categoryId).toBeNull();
    // #4332 puis `95ca2becd2` — `deletedForUserAt` a perdu son unique écrivain,
    // puis sa colonne, son `select` et ses deux déclarations de contrat.
    // L'assertion « vaut `null` » gelait sa PRÉSENCE ; devenue `undefined`, elle
    // ne mesurait plus rien. Celle-ci gèle son ABSENCE — strictement plus forte,
    // et alignée sur `security/no-writerless-conversation-field-guard.test.ts`,
    // qui interdit son retour côté production.
    expect(CONVERSATION_PREFERENCES_DEFAULTS).not.toHaveProperty('deletedForUserAt');
  });

  it('does not carry `version`', () => {
    // La constante est étalée par le RESET du `DELETE`, qui incrémente le
    // compteur dans le même `update`. Y poser `version` le rembobinerait à
    // chaque remise à zéro — et les autres appareils, qui arbitrent sur
    // `incoming.version <= local -> drop`, jetteraient alors toute écriture
    // faite après le reset jusqu'à ce que la séquence repasse au-dessus.
    // La branche « aucune ligne stockée » du GET pose son `version: 0`
    // elle-même, ce qui est un besoin distinct.
    expect(CONVERSATION_PREFERENCES_DEFAULTS).not.toHaveProperty('version');
  });
});

// ─── COMMUNITY_PREFERENCES_DEFAULTS ──────────────────────────────────────────

describe('COMMUNITY_PREFERENCES_DEFAULTS', () => {
  it('has notificationLevel all by default', () => {
    expect(COMMUNITY_PREFERENCES_DEFAULTS.notificationLevel).toBe('all');
    expect(COMMUNITY_PREFERENCES_DEFAULTS.isPinned).toBe(false);
    expect(COMMUNITY_PREFERENCES_DEFAULTS.isHidden).toBe(false);
  });
});

// ─── PRIVACY_PREFERENCES_DEFAULTS ────────────────────────────────────────────

describe('PRIVACY_PREFERENCES_DEFAULTS', () => {
  it('shows online status and last seen by default', () => {
    expect(PRIVACY_PREFERENCES_DEFAULTS.showOnlineStatus).toBe(true);
    expect(PRIVACY_PREFERENCES_DEFAULTS.showLastSeen).toBe(true);
  });

  it('save-media-to-gallery is false (privacy-safe default)', () => {
    expect(PRIVACY_PREFERENCES_DEFAULTS.saveMediaToGallery).toBe(false);
  });
});

// ─── PRIVACY_KEY_MAPPING ─────────────────────────────────────────────────────

describe('PRIVACY_KEY_MAPPING', () => {
  it('maps camelCase keys to kebab-case database keys', () => {
    expect(PRIVACY_KEY_MAPPING.showOnlineStatus).toBe('show-online-status');
    expect(PRIVACY_KEY_MAPPING.allowAnalytics).toBe('allow-analytics');
  });
});

describe('PRIVACY_KEY_REVERSE_MAPPING', () => {
  it('maps kebab-case back to camelCase', () => {
    expect(PRIVACY_KEY_REVERSE_MAPPING['show-online-status']).toBe('showOnlineStatus');
    expect(PRIVACY_KEY_REVERSE_MAPPING['save-media-to-gallery']).toBe('saveMediaToGallery');
  });

  it('is the inverse of PRIVACY_KEY_MAPPING for all keys', () => {
    for (const [camel, kebab] of Object.entries(PRIVACY_KEY_MAPPING)) {
      expect(PRIVACY_KEY_REVERSE_MAPPING[kebab]).toBe(camel);
    }
  });
});
