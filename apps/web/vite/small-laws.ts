/**
 * Les lois minuscules : un seul morceau pour tous ces modules de `src/lib`.
 * N'y ajouter qu'un module SANS import : un groupe nommé entraîne ses dépendances dans le morceau.
 */
export const SMALL_LAWS: readonly string[] = [
  'api/attachment-reaction-emit',
  'api/attachment-refusal',
  'api/call-keys',
  'api/capabilities',
  'api/email-mask',
  'api/feed-new-count',
  'api/friends-keys',
  'api/link-failure',
  'api/me-keys',
  'api/media-hub-cache',
  'api/page-age',
  'api/peek-engagement',
  'api/whole-reads',
  'canvas/fit',
  'e2ee/peer-device-key',
  'export/publication-image-store',
  'institutional-href',
  'kernel/kernel-availability',
  'kernel/kernel-kept',
  'lens/pagination',
  'lens/pinned-rail',
  'links/created-notice',
  'links/link-copy',
  'media/export-extensions',
  'media/served-media',
  'mee/template',
  'net/api-runtime-cache',
  'onboarding/landing-waiver',
  'reading-mode/scope',
  'shared-locations/share-origin',
  'storage-quota',
  'store-links',
  'stories/studio-seed',
  'view/announcement-tone',
  'view/attachment-open-report',
  'view/cold-state',
  'view/compact-count',
  'view/focus-trap',
  'view/ime-enter',
  'view/interval-clock',
  'view/media-actions',
  'view/message-metadata',
  'view/press-feedback',
  'view/reading-column',
  'view/safe-area',
  'view/sender-links',
  'view/thread-anchor',
  'view/video-handoff',
  'view/voice-wave',
];

const paths = new Set(SMALL_LAWS.map((law) => `/src/lib/${law}.ts`));

export function isSmallLaw(id: string): boolean {
  const at = id.lastIndexOf('/src/lib/');
  return at !== -1 && paths.has(id.slice(at));
}
