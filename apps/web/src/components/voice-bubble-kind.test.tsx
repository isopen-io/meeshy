import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { messagesOf } from '@/lib/api/fixtures';
import { MEDIA_CONVERSATION_ID, MEDIA_VOICE_EN_WITNESS_ID } from '@/lib/api/fixtures-media';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { Attachments } from './attachment-blocks';

beforeAll(async () => {
  ensureHappyDomRegistered();
  await Promise.all((['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const).map((language) => loadInterfaceCatalog(language)));
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  document.documentElement.lang = 'fr';
});

const audio = (patch: Partial<Attachment>): Attachment => {
  const found = messagesOf(MEDIA_CONVERSATION_ID).find((m) => m.id === MEDIA_VOICE_EN_WITNESS_ID)?.attachments?.[0];
  if (found === undefined) throw new Error('témoin introuvable');
  const { transcription: _transcription, translations: _translations, ...bare } = found;
  return { ...bare, ...patch };
};

const html = (attachment: Attachment) =>
  renderToStaticMarkup(<Attachments attachments={[attachment]} languages={['fr']} fallbackLanguage="fr" mediaFrame="box" />);

describe('un audio dit ce qu’il est avant qu’on l’écoute (#21179)', () => {
  test('un vocal garde sa forme d’onde nue : ni titre, ni nom, même nommé', () => {
    const markup = html(audio({ audioKind: 'voice', originalName: 'reunion-budget.m4a' }));
    expect(markup).toContain('data-voice-wave');
    expect(markup).not.toContain('data-voice-kind');
    expect(markup).not.toContain('data-voice-filename');
    expect(markup).not.toContain('data-voice-progress');
  });

  test('un fichier audio montre « Fichier audio », son nom même s’il ressemble à un vocal, et une barre de lecture', () => {
    const markup = html(audio({ audioKind: 'file', originalName: 'vocal.webm' }));
    expect(markup).toContain('data-voice-kind="file"');
    expect(markup).toContain('Fichier audio');
    expect(markup).toContain('vocal.webm');
    expect(markup).toContain('data-voice-progress');
    expect(markup).not.toContain('data-voice-wave');
  });

  test('un fichier audio dit son avancement une fois : l’anneau ; le rail reste neutre et porte le temps à contour', () => {
    const markup = html(audio({ audioKind: 'file', originalName: 'cours.mp3', duration: 75_000 }));
    expect(markup).not.toContain('data-voice-progress-fill');
    expect(markup).toMatch(/data-voice-progress[\s\S]*kit-wave-counter[^>]*data-voice-time[^>]*>1:15</);
    expect(markup.match(/data-voice-time/g)?.length).toBe(1);
    expect(markup.match(/>1:15</g)?.length).toBe(1);
  });

  test('au repos, ni fichier audio ni vocal ne montre la vitesse : elle vient avec l’écoute', () => {
    expect(html(audio({ audioKind: 'file', originalName: 'cours.mp3' }))).not.toContain('data-audio-speed');
    expect(html(audio({ audioKind: 'voice' }))).not.toContain('data-audio-speed');
  });

  test('un fichier de deux heures dit sa durée en heures', () => {
    expect(html(audio({ audioKind: 'file', originalName: 'reunion.m4a', duration: 6_728_000 }))).toContain('1:52:08');
  });

  test('une copie de talkie se titre « Talkie · pas entendu en direct », sans jamais son nom', () => {
    const markup = html(audio({ audioKind: 'talkie', originalName: 'talkie_2026-11-13_0905.aac' }));
    expect(markup).toContain('data-voice-kind="talkie"');
    expect(markup).toContain('Talkie · pas entendu en direct');
    expect(markup).not.toContain('talkie_2026');
    expect(markup).toContain('data-voice-wave');
  });

  test('une messagerie se titre « Message après un appel manqué », avec sa forme d’onde', () => {
    const markup = html(audio({ audioKind: 'voicemail', originalName: 'rappel-zoe.m4a' }));
    expect(markup).toContain('data-voice-kind="voicemail"');
    expect(markup).toContain('Message après un appel manqué');
    expect(markup).not.toContain('rappel-zoe');
    expect(markup).toContain('data-voice-wave');
  });

  test('sans nature, la devinette par le nom d’aujourd’hui reste : un nom lisible se montre, un nom fabriqué non', () => {
    expect(html(audio({ originalName: 'reunion-budget.m4a' }))).toContain('data-voice-filename');
    expect(html(audio({ originalName: 'vocal.webm' }))).not.toContain('data-voice-filename');
    expect(html(audio({ originalName: 'vocal.webm' }))).not.toContain('data-voice-kind');
  });

  test('le titre suit la langue d’interface', () => {
    document.documentElement.lang = 'en';
    expect(html(audio({ audioKind: 'file', originalName: 'cours.mp3' }))).toContain('Audio file');
    document.documentElement.lang = 'ar';
    expect(html(audio({ audioKind: 'voicemail', originalName: 'x.m4a' }))).toContain('رسالة بعد مكالمة فائتة');
  });

  test('le glyphe du titre est décoratif : le lecteur d’écran ne lit que le libellé', () => {
    const markup = html(audio({ audioKind: 'talkie', originalName: 'x.aac' }));
    const heading = markup.slice(markup.indexOf('data-voice-kind'));
    expect(heading.slice(0, heading.indexOf('Talkie'))).toContain('aria-hidden="true"');
  });
});
