import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { messagesOf } from '@/lib/api/fixtures';
import { MEDIA_CONVERSATION_ID, MEDIA_VOICE_EN_WITNESS_ID } from '@/lib/api/fixtures-media';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { AUDIO_TRACK_MIN_WIDTH } from '@/lib/view/audio-kind-presentation';

import { Attachments } from './attachment-blocks';
import { LENS_PREVIEW_GLYPHS } from './glyphs-lens-preview';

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

  test('un fichier audio montre « Fichier audio », son nom même s’il ressemble à un vocal, et une capsule', () => {
    const markup = html(audio({ audioKind: 'file', originalName: 'vocal.webm' }));
    expect(markup).toContain('data-voice-kind="file"');
    expect(markup).toContain('Fichier audio');
    expect(markup).toContain('vocal.webm');
    expect(markup).toContain('data-audio-capsule');
    expect(markup).not.toContain('data-voice-wave');
    expect(markup).not.toContain('data-voice-spectrum');
  });

  test('un fichier audio dit sa durée une seule fois, hors de la capsule, et sans compteur à contour', () => {
    const markup = html(audio({ audioKind: 'file', originalName: 'cours.mp3', duration: 75_000 }));
    expect(markup).not.toContain('kit-wave-counter');
    expect(markup).toMatch(/data-audio-capsule[\s\S]*data-audio-remaining[^>]*>1:15</);
    expect(markup.match(/>1:15</g)?.length).toBe(1);
  });

  test('la capsule se parcourt au doigt et au clavier : elle vit dans le curseur de la piste', () => {
    const markup = html(audio({ audioKind: 'file', originalName: 'cours.mp3', duration: 75_000 }));
    expect(markup).toMatch(/role="slider"[^>]*>[\s\S]*data-audio-capsule/);
  });

  test('au repos, un fichier audio montre déjà la vitesse, comme sur iOS ; un vocal l’attend de l’écoute', () => {
    expect(html(audio({ audioKind: 'file', originalName: 'cours.mp3' }))).toContain('data-speed-slot="shown"');
    expect(html(audio({ audioKind: 'voice' }))).toContain('data-speed-slot="resting"');
  });

  test('un vocal garde ses barres coloriées et son temps à contour', () => {
    const markup = html(audio({ audioKind: 'voice', duration: 75_000 }));
    expect(markup).toContain('data-voice-wave');
    expect(markup).toMatch(/kit-wave-counter[^>]*data-voice-time[^>]*>1:15</);
    expect(markup).not.toContain('data-audio-capsule');
    expect(markup).not.toContain('data-voice-spectrum');
  });

  test('un talkie se lit en spectre, dans le curseur de la piste, avec son temps à contour', () => {
    const markup = html(audio({ audioKind: 'talkie', originalName: 'x.aac', duration: 75_000 }));
    expect(markup).toMatch(/role="slider"[^>]*>[\s\S]*<canvas[^>]*data-voice-spectrum/);
    expect(markup).not.toContain('data-voice-wave');
    expect(markup).toMatch(/kit-wave-counter[^>]*data-voice-time[^>]*>1:15</);
  });

  test('sur le spectre, le temps se pose après les barres, dans le flux, jamais par-dessus ; l’onde le garde centré', () => {
    expect(html(audio({ audioKind: 'talkie', duration: 75_000 }))).toMatch(/<canvas[^>]*data-voice-spectrum[^>]*>(?:<\/canvas>)?<span[^>]*data-counter-place="inline"[^>]*data-voice-time/);
    expect(html(audio({ audioKind: 'voice', duration: 75_000 }))).toMatch(/data-counter-place="center"[^>]*data-voice-time/);
    expect(html(audio({ audioKind: 'voice', duration: 75_000 }))).not.toContain('data-counter-place="inline"');
  });

  test('la capsule d’un nom court et le spectre gardent une largeur propre ; l’onde n’en a pas besoin', () => {
    const minWidth = `min-width:${AUDIO_TRACK_MIN_WIDTH}`;
    expect(html(audio({ audioKind: 'file', originalName: 'a.mp3' }))).toMatch(new RegExp(`role="slider"[^>]*style="[^"]*${minWidth.replace(/[()]/g, '\\$&')}`));
    expect(html(audio({ audioKind: 'talkie' }))).toMatch(new RegExp(`role="slider"[^>]*style="[^"]*${minWidth.replace(/[()]/g, '\\$&')}`));
    expect(html(audio({ audioKind: 'voice' }))).not.toContain(minWidth);
  });

  test('un nom long garde sa fin et son extension : la tête vient d’abord, la fin ensuite', () => {
    const markup = html(audio({ audioKind: 'file', originalName: 'enregistrement-conference-annuelle-2026.mp3' }));
    expect(markup).toMatch(/data-voice-filename[^>]*>\s*<span[^>]*>enregistrement[^<]*<\/span>\s*<span[^>]*data-voice-filename-tail=""[^>]*>[^<]*\.mp3</);
  });

  test('en RTL, un nom de fichier latin garde sa tête avant son extension : son sens se lit sur son texte, pas sur la page', () => {
    const markup = html(audio({ audioKind: 'file', originalName: 'enregistrement-conference-annuelle-2026.mp3' }));
    expect(markup).toMatch(/<span[^>]*data-voice-filename(?:="")?[^>]*dir="auto"|<span[^>]*dir="auto"[^>]*data-voice-filename/);
  });

  test('un fichier de deux heures dit sa durée en heures', () => {
    expect(html(audio({ audioKind: 'file', originalName: 'reunion.m4a', duration: 6_728_000 }))).toContain('1:52:08');
  });

  test('une copie de talkie se titre « Talkie · pas entendu en direct », sans jamais son nom', () => {
    const markup = html(audio({ audioKind: 'talkie', originalName: 'talkie_2026-11-13_0905.aac' }));
    expect(markup).toContain('data-voice-kind="talkie"');
    expect(markup).toContain('Talkie · pas entendu en direct');
    expect(markup).not.toContain('talkie_2026');
    expect(markup).toContain('data-voice-spectrum');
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

describe('le glyphe du titre dit la nature du son, comme iOS (#21693)', () => {
  const glyphOf = (markup: string): string => {
    const heading = markup.slice(markup.indexOf('data-voice-kind'));
    return heading.slice(0, heading.indexOf('</svg>'));
  };

  test('un talkie porte les ondes radio, pas le micro de l’enregistrement', () => {
    const talkie = glyphOf(html(audio({ audioKind: 'talkie', originalName: 'x.aac' })));
    expect(talkie).toContain(LENS_PREVIEW_GLYPHS.broadcast.body.slice(0, 40));
  });

  test('une messagerie porte la bande, pas le téléphone', () => {
    const voicemail = glyphOf(html(audio({ audioKind: 'voicemail', originalName: 'x.m4a' })));
    expect(voicemail).toContain(LENS_PREVIEW_GLYPHS.voicemail.body.slice(0, 40));
  });
});
