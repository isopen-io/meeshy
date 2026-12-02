/**
 * L'APERÇU DE LISTE PORTE LA NATURE D'UN AUDIO (#21184) — sur les deux
 * canaux : la sélection REST et socket la charge, la projection la sert, et
 * une protection la retient comme tout détail de la pièce.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { resolvePreviewMediaFields, PREVIEW_MEDIA_ATTACHMENT_SELECT } from '../utils/lastMessagePreviewPrism';
import { conversationLastMessagePreviewSelect } from '../../routes/conversations/core-selects';
import { messageMinimalSchema } from '@meeshy/shared/types/api-schemas';

const voicemail = { id: 'att-1', mimeType: 'audio/mp4', originalName: 'voice.m4a', duration: 31000, audioKind: 'voicemail' };

describe('aperçu de liste — audioKind', () => {
  it('le charge par les deux sélections', () => {
    expect(PREVIEW_MEDIA_ATTACHMENT_SELECT).toMatchObject({ audioKind: true });
    expect(conversationLastMessagePreviewSelect.attachments.select).toMatchObject({ audioKind: true });
  });

  it('le sert sur la pièce d’aperçu', () => {
    const fields = resolvePreviewMediaFields({ attachments: [voicemail] });
    expect(fields.lastMessageAttachments[0]?.audioKind).toBe('voicemail');
  });

  it('sert null pour une pièce d’un ancien client', () => {
    const fields = resolvePreviewMediaFields({ attachments: [{ id: 'att-2', mimeType: 'audio/mp4' }] });
    expect(fields.lastMessageAttachments[0]?.audioKind).toBeNull();
  });

  it('le retient sous une vue unique, comme les autres détails', () => {
    const fields = resolvePreviewMediaFields({ attachments: [{ ...voicemail, isViewOnce: true }] });
    expect(fields.lastMessageAttachments[0]?.audioKind ?? null).toBeNull();
  });

  it('le déclare dans le schéma de réponse de l’aperçu REST', () => {
    const items = (messageMinimalSchema as any).properties.attachments.items.properties;
    expect(items.audioKind).toMatchObject({ type: 'string', nullable: true });
  });
});
