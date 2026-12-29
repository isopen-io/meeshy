import { QueryClient } from '@tanstack/react-query';
import { describe, expect, test } from 'bun:test';

import { performAdminImageUpload } from '@/lib/api/admin-user-images';
import { performCommunityImageUpload } from '@/lib/api/community-settings';
import { performGroupPhotoUpdate } from '@/lib/api/conversation-settings';
import type { HttpRequest } from '@/lib/api/http';
import { performImageUpdate } from '@/lib/api/profile-actions';
import { routedTransport } from '@/test-support/routed-transport';

import { uploadProfileImage } from './image-upload';

/**
 * #26812 — LA PART MONTÉE D'UNE PHOTO OU D'UNE BANNIÈRE arrive à l'écran qui
 * la montre, quel que soit celui qui la pose : le lecteur, un groupe, une
 * communauté, un administrateur. Le cercle est déterminé dès le premier octet.
 */
const file = new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' });
const recompress = async (blob: Blob) => blob;
const isOnline = () => true;

const uploading = () =>
  routedTransport((req: HttpRequest) => {
    if (!req.path.endsWith('/attachments/upload')) return { ok: false, status: 500, error: 'hors sujet' };
    req.onUploadProgress?.(1, 4);
    req.onUploadProgress?.(4, 4);
    return { ok: true, data: { attachments: [{ id: 'a1', fileUrl: '2026/12/65f0c0ffee/photo.jpg', mimeType: 'image/jpeg', fileSize: 4 }] } };
  }).transport;

type Report = (fraction: number) => void;

const HOSTS: Readonly<Record<string, (onProgress: Report) => Promise<unknown>>> = {
  'le téléversement partagé': (onProgress) => uploadProfileImage({ kind: 'avatar', file, onProgress, deps: { source: 'gateway', transport: uploading(), isOnline, recompress } }),
  'ma photo': (onProgress) =>
    performImageUpdate({ kind: 'avatar', file, onProgress, deps: { source: 'gateway', transport: uploading(), isOnline, recompress, queryClient: new QueryClient() } as never }),
  'la photo d’un groupe': (onProgress) =>
    performGroupPhotoUpdate({ deps: { source: 'gateway', transport: uploading(), queryClient: new QueryClient() }, conversationId: 'c-1', file, isOnline, recompress, onProgress }),
  'l’image d’une communauté': (onProgress) => performCommunityImageUpload({ kind: 'banner', file, onProgress, deps: { source: 'gateway', transport: uploading(), isOnline, recompress } }),
  'l’image d’un membre, posée par un administrateur': (onProgress) =>
    performAdminImageUpload({ userId: 'u-1', kind: 'avatar', file, onProgress, deps: { source: 'gateway', transport: uploading(), isOnline, recompress } }),
};

describe('la part montée arrive à l’écran', () => {
  Object.entries(HOSTS).forEach(([name, run]) => {
    test(name, async () => {
      const seen: number[] = [];
      await run((fraction) => seen.push(fraction));
      expect(seen).toEqual([0.25, 1]);
    });
  });
});
