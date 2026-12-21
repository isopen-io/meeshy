import { beforeAll, describe, expect, test } from 'bun:test';
import { CALL_CAPTURE_EVENT_KINDS, type CallCaptureEventKind } from '@meeshy/shared/types/call-capture';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import { JournalNoteCaption, JournalNoteSentence, type JournalNoteView } from './call-journal-note';

/**
 * **#24130 — LE JOURNAL D'UN APPEL DIT CHAQUE GESTE EN TEXTE ET EN ICÔNE** (directive porteur du
 * 2026-12-16). Les onze sortes servies par `captures[]` ont chacune leur phrase et leur icône ;
 * l'icône est décorative (la ligne se lit par sa phrase), et un geste de MOI se dit « Moi · … »,
 * jamais « Moi a coupé son micro ».
 */

const ink = { style: { color: '#f0a' } } as const;
const view = (kind: CallCaptureEventKind, overrides: Partial<JournalNoteView> = {}): JournalNoteView => ({ kind, name: 'Karim', ...overrides });
const sentence = (note: JournalNoteView, language: 'fr' | 'en' | 'ar' = 'fr') => renderToStaticMarkup(<JournalNoteSentence note={note} language={language} ink={ink} />);
const caption = (note: JournalNoteView, language: 'fr' | 'en' | 'ar' = 'fr') => renderToStaticMarkup(<JournalNoteCaption note={note} language={language} ink={ink} />);
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, '');

beforeAll(async () => {
  await Promise.all(SUPPORTED_INTERFACE_LANGUAGES.map((language) => loadInterfaceCatalog(language)));
});

const PHRASES: Readonly<Record<CallCaptureEventKind, string>> = {
  screenshot: 'Karim a fait une capture d’écran',
  recording: 'Karim a lancé un enregistrement d’écran',
  'recording-stopped': 'Karim a arrêté l’enregistrement d’écran',
  'screen-share-started': 'Karim a partagé son écran',
  'screen-share-stopped': 'Karim a arrêté le partage d’écran',
  'audio-off': 'Karim a coupé son micro',
  'audio-on': 'Karim a réactivé son micro',
  'video-off': 'Karim a coupé sa caméra',
  'video-on': 'Karim a activé sa caméra',
  'call-recording-started': 'Enregistrement de l’appel lancé',
  'call-recording-stopped': 'Enregistrement de l’appel arrêté',
};

describe('chaque sorte servie a sa phrase et son icône (#24130)', () => {
  test('les onze sortes, dans la phrase du Journal', () => {
    for (const kind of CALL_CAPTURE_EVENT_KINDS) expect({ kind, said: text(sentence(view(kind))) }).toEqual({ kind, said: PHRASES[kind] });
  });

  test('les onze sortes, dans la forme du bandeau « pseudo · action »', () => {
    expect(text(caption(view('audio-off')))).toBe('Karim · a coupé son micro');
    expect(text(caption(view('screen-share-started')))).toBe('Karim · a partagé son écran');
    expect(text(caption(view('call-recording-stopped')))).toBe('Enregistrement de l’appel arrêté');
  });

  test('chaque sorte porte UNE icône décorative, la sienne, et deux sortes n’en partagent jamais une', () => {
    const icons = CALL_CAPTURE_EVENT_KINDS.map((kind) => {
      for (const html of [sentence(view(kind)), caption(view(kind))]) {
        const icon = html.match(/<span[^>]*data-call-journal-note-icon="[^"]*"[^>]*><svg[\s\S]*?<\/svg><\/span>/g) ?? [];
        expect({ kind, count: icon.length, svg: html.match(/<svg/g)?.length }).toEqual({ kind, count: 1, svg: 1 });
        expect(icon[0]).toContain('aria-hidden="true"');
        expect(icon[0]).toContain(`data-call-journal-note-icon="${kind}"`);
      }
      return sentence(view(kind)).match(/<svg[\s\S]*?<\/svg>/)?.[0];
    });
    expect(new Set(icons).size).toBe(CALL_CAPTURE_EVENT_KINDS.length);
  });

  test('l’icône précède le pseudo : elle ouvre la ligne, en arabe comme en français', () => {
    expect(sentence(view('video-on'))).toMatch(/^<span[^>]*data-call-journal-note-icon="video-on"[^>]*><svg[\s\S]*<\/svg><\/span><strong/);
    expect(text(sentence(view('video-on'), 'ar'))).toBe('Karim شغّل الكاميرا');
  });

  test('l’anglais dit la même chose', () => {
    expect(text(sentence(view('recording-stopped'), 'en'))).toBe('Karim stopped the screen recording');
    expect(text(caption(view('video-off'), 'en'))).toBe('Karim · turned off their camera');
  });
});

describe('un geste de MOI se dit « Moi · … » (#24130)', () => {
  test('dans le Journal comme dans le bandeau, jamais « Moi a coupé son micro »', () => {
    const mine = view('audio-off', { name: null, mine: true });
    expect(text(sentence(mine))).toBe('Moi · a coupé son micro');
    expect(text(caption(mine))).toBe('Moi · a coupé son micro');
    expect(text(sentence(mine, 'en'))).toBe('Me · muted their mic');
  });

  test('sans nom, un pair reste « Participant »', () => {
    expect(text(sentence(view('video-on', { name: null })))).toBe('Participant a activé sa caméra');
  });
});
