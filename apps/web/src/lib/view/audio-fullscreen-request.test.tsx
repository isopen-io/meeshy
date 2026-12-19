import { afterEach, describe, expect, test } from 'bun:test';

import { kitMount } from '@/test-support/kit-mount';

import { carryAudio, dropCarriedAudio } from './audio-carry';
import { AUDIO_FULLSCREEN_REQUEST_MS, pendingAudioFullscreen, requestAudioFullscreen, useAudioFullscreenRequest } from './audio-fullscreen-request';
import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment } from '@/lib/api/types';

const { mount } = kitMount();

function Bubble({ id, onOpen }: { readonly id: string; readonly onOpen: () => void }) {
  useAudioFullscreenRequest(id, onOpen);
  return <span data-bubble={id} />;
}

const realNow = Date.now;
afterEach(() => {
  Date.now = realNow;
  requestAudioFullscreen(null);
});

describe('la demande de plein écran du mini-lecteur a une échéance (#21529)', () => {
  test('une bulle montée à temps ouvre, une seule fois', () => {
    const opened: string[] = [];
    requestAudioFullscreen('a-1');
    mount(<Bubble id="a-1" onOpen={() => opened.push('a-1')} />);
    expect(opened).toEqual(['a-1']);
    expect(pendingAudioFullscreen()).toBeNull();
    mount(<Bubble id="a-1" onOpen={() => opened.push('encore')} />);
    expect(opened).toEqual(['a-1']);
  });

  test('une bulle montée après l’échéance n’ouvre rien, et la demande s’efface', () => {
    const opened: string[] = [];
    const asked = realNow();
    Date.now = () => asked;
    requestAudioFullscreen('a-2');
    Date.now = () => asked + AUDIO_FULLSCREEN_REQUEST_MS + 1;
    expect(pendingAudioFullscreen()).toBeNull();
    mount(<Bubble id="a-2" onOpen={() => opened.push('a-2')} />);
    expect(opened).toEqual([]);
  });

  test('rendre la piste confiée efface la demande', () => {
    const voice = { ...attachmentDefaults, id: 'a-3', messageId: 'm', fileName: 'n.wav', originalName: 'n.wav', mimeType: 'audio/wav', fileUrl: '', uploadedBy: 'u', createdAt: '2026-12-04T09:00:00.000Z' } as Attachment;
    carryAudio({ attachment: voice, trackUrl: '', trackLanguage: 'fr', positionMs: 0, rate: 1, title: null });
    requestAudioFullscreen('a-3');
    dropCarriedAudio();
    expect(pendingAudioFullscreen()).toBeNull();
  });
});
