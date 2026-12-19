import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadCallControlsCatalog } from '@/lib/i18n-call-controls-catalog';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';

import type { TranscriptLine, TranscriptNote } from '@/lib/calls/call-transcript';
import { authorInk } from '@/lib/view/author-ink';

import { readFileSync } from 'node:fs';

import { BOUNDED_JOURNAL_CLASS } from './call-journal-fold';
import { appQueryClient } from '@/lib/api/query-client';
import { callTranscriptQueryKey } from '@/lib/calls/call-transcript';

import { CallDetailTranscriptSection } from '@/routes/call-detail-parts';

import { CallTranscriptLines, CallTranscriptPanel } from './call-transcript-panel';

/**
 * LE JOURNAL D'APRÈS L'APPEL, FIDÈLE (#16634, `docs/product/appels-vue-finale.md`
 * loi 7) — chaque ligne garde la couleur de son auteur, sur le nom ET sur la
 * phrase servie, rendue lisible sur le fond du fil (`authorInk`) ; l'original,
 * quand on le demande, reste à l'encre secondaire.
 */

/* Chargé AVANT la collecte des `describe` : `Original · …` lit le catalogue des contrôles d'appel, que le lecteur du fil charge avec le panneau. */
await loadCallControlsCatalog('fr');

const line = (overrides: Partial<TranscriptLine> = {}): TranscriptLine => ({
  id: 's-1',
  speakerId: 'u-awa',
  speakerName: 'Awa',
  mine: false,
  offsetMs: 4_000,
  original: 'Can you hear me?',
  originalLanguage: 'en',
  text: 'Tu m’entends ?',
  language: 'fr',
  translated: true,
  ...overrides,
});

const render = (lines: readonly TranscriptLine[], original = false) => renderToStaticMarkup(<CallTranscriptLines lines={lines} language="fr" original={original} />);

const inkOf = (html: string, marker: string): readonly string[] => {
  const entry = html.split('<li').find((chunk) => chunk.includes(marker)) ?? '';
  return [...entry.matchAll(/--author-ink-dark:(#[0-9a-f]{6})/g)].map((match) => match[1] ?? '');
};

describe('le journal d’après l’appel (#16634)', () => {
  test('le nom ET la phrase TRADUITE d’un pair portent son encre d’auteur', () => {
    const html = render([line()]);
    const ink = authorInk({ authorId: 'u-awa', name: 'Awa' });
    expect(inkOf(html, 'data-call-transcript-line="peer"')).toEqual([ink.dark, ink.dark]);
    expect(html).toContain(`--author-ink-light:${ink.light}`);
    expect(html).toMatch(/class="[^"]*author-ink[^"]*"[^>]*>Awa</);
    expect(html).toMatch(/class="[^"]*author-ink[^"]*"[^>]*>Tu m’entends \?</);
  });

  test('mon nom porte MA couleur ; ma parole, jamais traduite, reste à l’encre du thème', () => {
    const html = render([line({ id: 's-2', speakerId: 'u-moi', speakerName: 'Moi', mine: true, text: 'Oui', original: 'Oui', translated: false })]);
    expect(inkOf(html, 'data-call-transcript-line="mine"')).toEqual([authorInk({ authorId: 'u-moi', name: 'Moi' }).dark]);
    expect(html).toMatch(/data-call-transcript-text="original"[^>]*>Oui</);
  });

  test('deux auteurs, deux couleurs', () => {
    const html = render([line(), line({ id: 's-3', speakerId: 'u-karim', speakerName: 'Karim' })]);
    const [awa, karim] = html.split('<li').slice(1).map((chunk) => /--author-ink-dark:(#[0-9a-f]{6})/.exec(chunk)?.[1]);
    expect(awa).toBe(authorInk({ authorId: 'u-awa', name: 'Awa' }).dark);
    expect(karim).toBe(authorInk({ authorId: 'u-karim', name: 'Karim' }).dark);
  });

  test('« Voir l’original » rend ce qui a été dit, à l’encre du thème : seule une traduction prend la couleur', () => {
    const html = render([line()], true);
    expect(html).toMatch(/data-call-transcript-text="original"[^>]*>Can you hear me\?</);
    expect(inkOf(html, 'data-call-transcript-line="peer"')).toHaveLength(1);
  });
});

describe('les captures dans le journal d’après l’appel (#16665)', () => {
  const notes: readonly TranscriptNote[] = [
    { id: 'cap-1', kind: 'screenshot', userId: 'u-karim', name: 'Karim', offsetMs: 6_000 },
    { id: 'cap-2', kind: 'call-recording-started', userId: 'u-awa', name: 'Awa', offsetMs: 1_000 },
  ];
  const html = renderToStaticMarkup(<CallTranscriptLines lines={[line({ offsetMs: 4_000 }), line({ id: 's-9', offsetMs: 9_000 })]} notes={notes} language="fr" original={false} />);

  test('chaque capture entre à son heure dans l’appel, parmi les phrases', () => {
    const order = [...html.matchAll(/data-call-transcript-(?:line|note)="([^"]+)"/g)].map((match) => match[1]);
    expect(order).toEqual(['call-recording-started', 'peer', 'screenshot', 'peer']);
  });

  test('« Karim a fait une capture d’écran » : la phrase à l’encre secondaire, le pseudo seul à son encre d’auteur, l’heure au bout', () => {
    const entry = html.split('<li').find((chunk) => chunk.includes('data-call-transcript-note="screenshot"')) ?? '';
    expect(entry).toContain('00:06');
    expect(entry).toContain('style="color:var(--color-ios-ink-2)" dir="ltr" data-call-transcript-note-text=""');
    expect(entry).toMatch(/<strong class="author-ink" style="[^"]*" data-call-journal-note-name=""><bdi>Karim<\/bdi><\/strong> a fait une capture d’écran/);
    expect(entry).toContain(`--author-ink-dark:${authorInk({ authorId: 'u-karim', name: 'Karim' }).dark}`);
  });

  test('#24130 — un geste de micro, de caméra ou de partage se lit en TEXTE ET EN ICÔNE', () => {
    const gestures = renderToStaticMarkup(
      <CallTranscriptLines lines={[]} notes={[{ id: 'g-1', kind: 'audio-off', userId: 'u-karim', name: 'Karim', offsetMs: 2_000 }, { id: 'g-2', kind: 'screen-share-started', userId: 'u-karim', name: 'Karim', offsetMs: 3_000 }]} language="fr" original={false} />,
    );
    expect(gestures).toMatch(/data-call-journal-note-icon="audio-off"[^>]*><svg[\s\S]*?<\/svg><\/span><strong[^>]*><bdi>Karim<\/bdi><\/strong> a coupé son micro/);
    expect(gestures).toMatch(/data-call-journal-note-icon="screen-share-started"[\s\S]*a partagé son écran/);
  });

  test('l’enregistrement consenti : « Enregistrement de l’appel lancé »', () => {
    expect(html).toContain('Enregistrement de l’appel lancé');
  });
});

describe('« Original · … » sous chaque phrase traduite, après l’appel (#17340, #17878 A1.8, A2.3)', () => {
  const originalLines = (html: string): readonly string[] => [...html.matchAll(/data-call-transcript-original-line=""[^>]*>(.*?)<\/span>\s*<\/li>/g)].map((match) => match[0]);

  test('une phrase traduite porte son original dessous, étiqueté « Original · »', () => {
    const html = render([line()]);
    expect(html).toContain('data-call-transcript-original-line=""');
    expect(html).toMatch(/Original · <span[^>]*data-call-original-text="">Can you hear me\?<\/span>/);
  });

  test('l’original se lit à l’encre secondaire du FIL, jamais à celle du verre d’appel', () => {
    const html = render([line()]);
    const entry = html.split('data-call-transcript-original-line=""')[0]?.split('<span').pop() ?? '';
    expect(entry).toContain('color:var(--color-ios-ink-2)');
    expect(html).not.toContain('--color-on-media-3');
  });

  test('ma phrase et une phrase non traduite n’ont pas de ligne « Original · »', () => {
    const html = render([line({ id: 's-2', speakerId: 'u-moi', speakerName: 'Moi', mine: true, text: 'Oui', original: 'Oui', translated: false }), line({ id: 's-3', translated: false, text: 'Hello', original: 'Hello', language: 'en' })]);
    expect(html).not.toContain('data-call-transcript-original-line');
  });

  test('la bascule « Voir l’original » INVERSE les deux lignes : rien ne disparaît', () => {
    const html = render([line()], true);
    expect(html).toMatch(/data-call-transcript-text="original"[^>]*>Can you hear me\?</);
    expect(html).toContain('data-call-transcript-translated-line=""');
    expect(html).toMatch(/Traduit · <span[^>]*data-call-translated-text="">Tu m’entends \?<\/span>/);
    expect(html).not.toContain('data-call-transcript-original-line');
  });

  test('chaque phrase traduite a SA ligne', () => {
    const html = render([line(), line({ id: 's-4', original: 'Hi', text: 'Salut' })]);
    expect(originalLines(html)).toHaveLength(2);
  });
});

describe('la bascule inverse les deux lignes de TOUT l’appel (#17897, loi 7, #17862)', () => {
  const entryOf = (html: string): string => html.split('<li').find((chunk) => chunk.includes('data-call-transcript-line="peer"')) ?? '';
  const footOf = (original: boolean) => renderToStaticMarkup(<CallTranscriptLines lines={[line()]} language="fr" original={original} onToggleOriginal={() => undefined} />);

  test('par défaut : la traduction à la couleur d’auteur EN TÊTE, « Original · … » dessous', () => {
    const entry = entryOf(render([line()]));
    expect(entry.indexOf('data-call-transcript-text="translated"')).toBeGreaterThan(-1);
    expect(entry.indexOf('data-call-transcript-text="translated"')).toBeLessThan(entry.indexOf('Original · '));
  });

  test('inversé : l’original EN TÊTE à l’encre du thème, « Traduit · … » dessous à l’encre secondaire du fil', () => {
    const entry = entryOf(render([line()], true));
    expect(entry.indexOf('data-call-transcript-text="original"')).toBeLessThan(entry.indexOf('Traduit · '));
    expect(entry).toMatch(/color:var\(--color-ios-ink\)[^>]*data-call-transcript-text="original"/);
    expect(entry).toMatch(/color:var\(--color-ios-ink-2\)[^>]*data-call-transcript-translated-line=""/);
    expect(entry).not.toContain('--color-on-media-3');
  });

  test('chaque ligne porte SA langue et dir="auto" : l’original en tête comme la traduction dessous', () => {
    const inverted = entryOf(render([line()], true));
    expect(inverted).toMatch(/dir="auto" lang="en" data-call-transcript-text="original"/);
    expect(inverted).toMatch(/lang="fr"[^>]*data-call-translated-text=""|data-call-translated-text=""[^>]*lang="fr"/);
    expect(inverted).toMatch(/<span dir="auto"[^>]*data-call-translated-text=""/);
    const standard = entryOf(render([line()]));
    expect(standard).toMatch(/<span dir="auto" lang="en"[^>]*data-call-original-text=""/);
  });

  test('TOUTES les phrases traduites s’inversent ; ma phrase et une phrase sans traduction restent seules', () => {
    const lines = [line(), line({ id: 's-4', original: 'Hi', text: 'Salut' }), line({ id: 's-5', mine: true, speakerId: 'u-moi', translated: false, text: 'Oui', original: 'Oui' }), line({ id: 's-6', translated: false, text: 'Hello', original: 'Hello', language: 'en' })];
    const html = render(lines, true);
    expect(html.match(/data-call-transcript-translated-line=""/g)).toHaveLength(2);
    expect(html.match(/data-call-transcript-text="original"/g)).toHaveLength(4);
    expect(html).not.toContain('data-call-transcript-original-line');
    expect(render(lines, false).match(/data-call-transcript-original-line=""/g)).toHaveLength(2);
  });

  test('le pied dit « Voir l’original » puis « Voir la traduction », et aria-pressed suit l’état', () => {
    expect(footOf(false)).toMatch(/aria-pressed="false"[^>]*data-call-transcript-original="">Voir l’original</);
    expect(footOf(true)).toMatch(/aria-pressed="true"[^>]*data-call-transcript-original="">Voir la traduction</);
  });

  test('la cible du pied tient les 44 px', () => {
    expect(footOf(false)).toContain('min-h-11');
  });
});

describe('les mots du journal, dans les sept langues (#17878 A1.3, A1.13)', () => {
  const shown: Readonly<Record<string, string>> = { fr: 'Afficher la transcription', en: 'Show transcript', es: 'Mostrar la transcripción', de: 'Transkript anzeigen', it: 'Mostra la trascrizione', pt: 'Mostrar a transcrição', ar: 'إظهار النص المكتوب' };
  const empty: Readonly<Record<string, string>> = { fr: 'Aucune transcription', en: 'No transcript', es: 'Sin transcripción', de: 'Keine Transkription', it: 'Nessuna trascrizione', pt: 'Sem transcrição', ar: 'لا يوجد تفريغ' };

  test('replié, la bascule dit « Afficher la transcription » ; vide, le journal dit « Aucune transcription » — comme iOS et Android', async () => {
    expect([...SUPPORTED_INTERFACE_LANGUAGES].sort()).toEqual(Object.keys(shown).sort());
    for (const language of SUPPORTED_INTERFACE_LANGUAGES) {
      await loadInterfaceCatalog(language);
      expect(translate(language, 'callTranscript.show')).toBe(shown[language] ?? '');
      expect(translate(language, 'callTranscript.empty')).toBe(empty[language] ?? '');
    }
  });
});

/**
 * A1.19 (#18225) — le lecteur d'écran lit chaque phrase d'un trait, dans l'ordre où l'œil la lit : « nom, heure : ligne
 * en tête. Original : … » (« Traduit : … » une fois la bascule posée), comme iOS (`.accessibilityElement(children:
 * .combine)` + `spokenLabel`) et Android (`CallTranscriptRowAccessibility`). Les morceaux visibles se taisent : le
 * lecteur ne les lit plus un à un.
 */
describe('une phrase du journal se lit d’un trait (A1.19)', () => {
  const entryOf = (html: string, marker = 'data-call-transcript-line="peer"'): string => html.split('<li').find((chunk) => chunk.includes(marker)) ?? '';
  const spokenOf = (entry: string): readonly string[] => [...entry.matchAll(/<span class="sr-only" data-call-transcript-spoken="">(.*?)<\/span>/g)].map((match) => match[1] ?? '');

  test('par défaut : « Awa, 00:04 : Tu m’entends ?. Original : Can you hear me? », en UNE phrase', () => {
    expect(spokenOf(entryOf(render([line()])))).toEqual(['Awa, 00:04 : Tu m’entends ?. Original : Can you hear me?']);
  });

  test('« Voir l’original » posé : l’original en tête, puis « Traduit : … »', () => {
    expect(spokenOf(entryOf(render([line()], true)))).toEqual(['Awa, 00:04 : Can you hear me?. Traduit : Tu m’entends ?']);
  });

  test('ma phrase, jamais traduite, se lit seule sous « Vous »', () => {
    const html = render([line({ id: 's-2', speakerId: 'u-moi', speakerName: 'Moi', mine: true, text: 'Oui', original: 'Oui', translated: false })]);
    expect(spokenOf(entryOf(html, 'data-call-transcript-line="mine"'))).toEqual(['Vous, 00:04 : Oui']);
  });

  test('les morceaux visibles — le nom et l’heure, la ligne en tête, la ligne dessous — sont tus au lecteur d’écran', () => {
    const entry = entryOf(render([line()]));
    expect(entry).toMatch(/<span class="flex justify-between[^"]*"[^>]*aria-hidden="true"/);
    expect(entry).toMatch(/data-call-transcript-text="translated"[^>]*aria-hidden="true"/);
    expect(entry).toMatch(/data-call-transcript-original-line=""[^>]*aria-hidden="true"/);
  });

  test('les mots de la ligne dessous suivent la langue de l’interface', async () => {
    await loadCallControlsCatalog('en');
    await loadInterfaceCatalog('en');
    const html = renderToStaticMarkup(<CallTranscriptLines lines={[line()]} language="en" original />);
    expect(spokenOf(entryOf(html))).toEqual(['Awa, 00:04 : Can you hear me?. Translated : Tu m’entends ?']);
  });
});

describe('#19687 — sous la carte du fil, le journal ENTIER tient dans une zone qui défile seule', () => {
  test('la zone plafonne sa hauteur et défile, au clavier aussi', () => {
    const classes = BOUNDED_JOURNAL_CLASS.split(' ');
    for (const needed of ['max-h-[25rem]', 'overflow-y-auto', 'overscroll-contain']) expect(classes).toContain(needed);
    const fold = readFileSync(new URL('./call-journal-fold.tsx', import.meta.url), 'utf8');
    expect(fold).toContain('<div tabIndex={0} className={BOUNDED_JOURNAL_CLASS} data-call-transcript-scroll="">');
  });

  test('le journal lui-même ne coupe rien : 300 phrases, 300 lignes', () => {
    const many = Array.from({ length: 300 }, (_, n) => line({ id: `s-${n}`, offsetMs: n * 1_000, text: `Phrase ${n}` }));
    const html = renderToStaticMarkup(<CallTranscriptLines lines={many} language="fr" original={false} />);
    expect(html.match(/data-call-transcript-line=/g)?.length).toBe(300);
  });

  test('la page de détail garde sa hauteur : seule la carte du fil borne le journal', () => {
    expect(readFileSync(new URL('../routes/call-detail-parts.tsx', import.meta.url), 'utf8')).not.toContain('data-call-transcript-scroll');
  });
});

describe('la fiche ne montre pas de transcription vide (#21935)', () => {
  const section = (html: string) =>
    renderToStaticMarkup(
      <CallDetailTranscriptSection id="t-call-q" title="Transcription de l’appel">
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </CallDetailTranscriptSection>,
    );

  test('la section est cachée tant qu’elle ne tient ni phrase, ni note, ni erreur', () => {
    expect(section('')).toContain('class="call-transcript-section"');
    const sheet = readFileSync(new URL('../styles/call-dial.css', import.meta.url), 'utf8');
    expect(sheet).toMatch(/\.call-transcript-section \{\s*display: none;/);
    expect(sheet).toContain(".call-transcript-section:has([data-call-transcript='error'], [data-call-transcript-line], [data-call-transcript-note]) {\n  display: grid;");
  });

  test('le titre de section est posé par la fiche, aligné sur les autres titres', () => {
    expect(section('')).toMatch(/<section aria-labelledby="t-call-q"[^>]*><h3 id="t-call-q" class="px-4 pt-3 text-caption font-semibold"[^>]*>Transcription de l’appel<\/h3>/);
  });

  test('un moteur sans :has() montre la section plutôt que de cacher une transcription pleine', () => {
    const sheet = readFileSync(new URL('../styles/call-dial.css', import.meta.url), 'utf8');
    expect(sheet).toMatch(/@supports not selector\(:has\(\*\)\) \{\s*\.call-transcript-section \{\s*display: grid;/);
  });

  test('les phrases s’alignent sur le titre de la section, pas sur le bord de la carte', () => {
    expect(section('')).toMatch(/<\/h3><div class="px-4"><div><\/div><\/div><\/section>/);
  });

  test('les marqueurs qui la révèlent sont ceux que le panneau rend', async () => {
    await loadCallControlsCatalog('fr');
    appQueryClient.setQueryData(callTranscriptQueryKey('call-q-full'), {
      callId: 'call-q-full',
      startedAtMs: 0,
      segments: [{ id: 's1', speakerId: 'u-awa', speakerDisplayName: 'Awa', capturedAtMs: 4000, text: 'Bonjour', language: 'fr', translations: [] }],
      captures: [],
    });
    expect(renderToStaticMarkup(<CallTranscriptPanel callId="call-q-full" language="fr" />)).toContain('data-call-transcript-line=');
    expect(renderToStaticMarkup(<CallTranscriptPanel callId="call-q-pending" language="fr" />)).toContain('data-call-transcript="loading"');
  });
});
