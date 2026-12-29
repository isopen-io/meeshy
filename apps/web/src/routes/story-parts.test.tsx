import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { CSSProperties } from 'react';

import type { StoryPlaybackGroup } from '@/lib/stories/playback';
import { readerCardFraming, type ReaderCardFraming } from '@/lib/stories/framing';

import { ProgressBars, StoryMediaLayer } from './story-parts';

/**
 * `StoryMediaLayer` — UNE STORY VIDÉO SE JOUE (#6801, découpe de #6276).
 *
 * Mesuré avant ce lot : le lecteur ne regardait JAMAIS le `mimeType`. Tout
 * média servi était monté dans un `<img>` ; une story vidéo échouait donc à
 * son `onError`, posait `mediaFailed`, et le lecteur affichait « Média
 * indisponible » — alors que la passerelle sert le fichier correctement.
 * Une story vidéo publiée depuis iOS ou Android était illisible sur le web,
 * et l'échec était SILENCIEUX : aucune erreur console, juste un écran qui
 * affirme une absence.
 *
 * La donnée nécessaire était déjà servie et déclarée :
 * `StoryTrayMedia.mimeType` (`lib/api/stories.ts:41-47`).
 *
 * L'élection se fait par `feedMediaKindOf` (`lib/feed/layout.ts:43`), la loi
 * DÉJÀ partagée par le fil — jamais un second test de préfixe MIME : c'est
 * ainsi qu'on fabrique deux lois qui divergent.
 */
const BACKGROUND = { background: '#112233' };

const props = {
  storyId: 's-1',
  mediaSrc: 'https://gate.meeshy.me/api/v1/attachments/file/media',
  showsMedia: true,
  hasMedia: true,
  background: BACKGROUND,
  caption: null,
  onReady: () => undefined,
  onFailed: () => undefined,
};

describe('StoryMediaLayer — le type du média élit l’élément', () => {
  test('une story VIDÉO monte un `<video>` qui porte sa source, jamais un `<img>`', () => {
    const html = renderToStaticMarkup(
      <StoryMediaLayer {...props} mimeType="video/mp4" mediaSrc="https://gate.meeshy.me/story.mp4" />,
    );

    expect(html).toContain('<video');
    expect(html).toContain('https://gate.meeshy.me/story.mp4');
    expect(html).not.toContain('<img');
  });

  /**
   * MUETTE ET EN BOUCLE, comme iOS — une story s'ouvre sans demander la
   * permission de faire du bruit, et `playsInline` évite que Safari iOS la
   * passe en plein écran natif par-dessus le lecteur.
   */
  test('la vidéo d’une story est muette et lue en ligne', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="video/quicktime" />);

    expect(html).toContain('muted');
    expect(html).toContain('playsInline');
  });

  /**
   * **LA BOUCLE MANQUAIT, ET LE DOC-COMMENT VOISIN LA PROMETTAIT DÉJÀ** (#6836).
   *
   * Le témoin ci-dessus s'intitule « MUETTE ET EN BOUCLE, comme iOS » depuis
   * #6801 — mais il ne vérifie que `muted` et `playsInline`, et le composant
   * ne pose aucun `loop`. La prose affirmait ce que le code ne faisait pas, et
   * personne ne pouvait le voir : aucune story du corpus n'était une vidéo.
   *
   * Mesuré au navigateur sur `/story/st-video` le 2026-09-16 : le clip de 3 s
   * atteint `ended` à t+4 s et GÈLE sur sa dernière trame pendant que la barre
   * de progression poursuit jusqu'à 99 %. La moitié de la story est une image
   * figée qui prétend avancer.
   *
   * `slideDurationMs` (`lib/stories/playback.ts`) donne à la diapositive une
   * durée en cycles ENTIERS du média ; `loop` est ce qui rend ces cycles
   * réels. Les deux ensemble, jamais l'un sans l'autre : la durée seule
   * laisserait le gel, la boucle seule laisserait la troncature.
   */
  test('la vidéo d’une story BOUCLE — sans `loop`, un clip plus court que la diapositive gèle sur sa dernière trame', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="video/webm" />);

    expect(html).toContain('loop');
  });

  test('une story IMAGE monte toujours son `<img>` — l’élection ne touche pas l’existant', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="image/jpeg" />);

    expect(html).toContain('<img');
    expect(html).not.toContain('<video');
  });

  /**
   * UN `mimeType` ABSENT RESTE UNE IMAGE — la passerelle sert l'absence en
   * `null`, et le corpus d'avant ce lot n'en porte pas. Retomber sur le repli
   * « indisponible » rendrait illisibles les stories qui marchaient.
   */
  test('un `mimeType` absent se rend en image, jamais en repli', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} />);

    expect(html).toContain('<img');
  });

  test('un média inexploitable dessine « Média indisponible », jamais un élément vide', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} showsMedia={false} mimeType="video/mp4" />);

    expect(html).toContain('Média indisponible');
    expect(html).not.toContain('<video');
  });

  test('une story de TEXTE rend sa légende servie, avec sa langue', () => {
    const html = renderToStaticMarkup(
      <StoryMediaLayer {...props} showsMedia={false} hasMedia={false} caption={{ text: 'Bonjour', language: 'fr' }} />,
    );

    expect(html).toContain('Bonjour');
    expect(html).toContain('lang="fr"');
  });
});

/**
 * LE SEGMENT ACTIF SE PARCOURT AU DOIGT (#7879) — il devient un slider, et
 * lui SEUL : les segments passés et à venir restent des capsules de lecture.
 */
describe('ProgressBars — le segment actif est un slider (#7879)', () => {
  const group: StoryPlaybackGroup = {
    authorId: 'u-1',
    author: undefined,
    stories: [
      { id: 'a', createdAt: '2026-09-25T10:00:00Z' },
      { id: 'b', createdAt: '2026-09-25T10:01:00Z' },
      { id: 'c', createdAt: '2026-09-25T10:02:00Z' },
    ],
    isMine: false,
    hasUnseen: true,
    latestAt: 0,
  };
  const html = renderToStaticMarkup(
    <ProgressBars
      group={group}
      index={1}
      slideKey="b"
      durationSeconds={6}
      language="fr"
      painterRef={{ current: null }}
      onScrubStart={() => undefined}
      onScrub={() => undefined}
      onScrubEnd={() => undefined}
    />,
  );

  test('UN seul slider, centré dans sa zone, et plus aucune progressbar qui l’avalerait', () => {
    expect(html.match(/role="slider"/g) ?? []).toHaveLength(1);
    expect(html).toContain('data-align="center"');
    expect(html).not.toContain('role="progressbar"');
  });

  test('le groupe garde son nom — la position de la story dans la série', () => {
    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Story 2 sur 3"');
  });
});

describe('StoryMediaLayer — le texte d’une story de texte (#9074)', () => {
  test('ses adresses passent par /l/ quand la carte les porte, et réclament le geste', () => {
    const html = renderToStaticMarkup(
      <StoryMediaLayer
        {...props}
        mediaSrc=""
        showsMedia={false}
        hasMedia={false}
        caption={{ text: 'Rendez-vous https://exemple.org/rdv', language: 'fr' }}
        trackingLinks={[{ url: 'https://exemple.org/rdv', token: 'Rdv7' }]}
      />,
    );
    expect(html).toContain('href="/l/Rdv7"');
    expect(html).toContain('>m+Rdv7</a>');
    expect(html).toContain('data-claims-gesture');
  });
});

/**
 * LE CHEMIN v1 SUR LE PLATEAU (#6926) — `StoryMediaLayer` (fond +
 * `storyEffects.background`/`content`) se pose dans le MÊME plateau
 * (`readerCanvasFraming`) que le moteur de scène v3, avec les mêmes
 * couloirs (en-tête `safeTop + 72`, bas 64, côtés 8, coins 22 à l’écran)
 * et le même comportement d’appui long (`.carded` / `.free`). Sans
 * enveloppe, une story v1 et une story v3 défilées à la suite n’occupent
 * ni le même rectangle ni les mêmes marges.
 *
 * L’enveloppe est lue dans le balisage rendu (`data-story-media-box`) :
 * ses champs sont comparés au `readerCardFraming` UNIQUE calculé pour le
 * test, jamais à une géométrie recopiée dans le témoin.
 */
const IPHONE = { width: 390, height: 844 };
const CARDED = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'carded' });
const FREE = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'free' });

function envelopeStyle(html: string): Record<string, string> {
  const tag = html.match(/<div[^>]*\bdata-story-media-box\b[^>]*>/)?.[0];
  if (tag === undefined) throw new Error('enveloppe data-story-media-box attendue');
  const style = tag.match(/\bstyle="([^"]*)"/)?.[1];
  if (style === undefined) throw new Error('enveloppe sans style');
  return Object.fromEntries(
    style
      .split(';')
      .filter((declaration) => declaration.length > 0)
      .map((declaration) => {
        const separator = declaration.indexOf(':');
        return [declaration.slice(0, separator).trim(), declaration.slice(separator + 1).trim()];
      }),
  );
}

function px(style: Record<string, string>, name: string): number {
  const value = Number.parseFloat(style[name] ?? '');
  expect(Number.isFinite(value)).toBe(true);
  return value;
}

/** Le rectangle occupé À L’ÉCRAN : bornes intrinsèques × échelle. */
function expectEnvelopeOnPlateau(html: string, framing: typeof CARDED): Record<string, string> {
  const style = envelopeStyle(html);
  expect(style.position).toBe('absolute');
  expect(px(style, 'left')).toBeCloseTo(framing.canvas.x, 5);
  expect(px(style, 'top')).toBeCloseTo(framing.canvas.y, 5);
  expect(px(style, 'width')).toBeCloseTo(framing.canvas.width, 5);
  expect(px(style, 'height')).toBeCloseTo(framing.canvas.height, 5);
  expect(style.transform).toBe(`translateY(${framing.offsetY}px) scale(${framing.scale})`);
  expect(style['transform-origin']).toBe('center');
  expect(style.transition).toBe('transform 180ms ease, border-radius 180ms ease');
  expect(px(style, 'border-radius')).toBeCloseTo(framing.cornerRadius, 5);
  expect(style.overflow).toBe('hidden');
  return style;
}

describe('StoryMediaLayer — le chemin v1 sur le plateau du lecteur (#6926)', () => {
  test('carded : une story IMAGE occupe le rectangle 9:16 du plateau, dans ses couloirs, coins compensés', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="image/jpeg" framing={CARDED} />);

    expect(html).toContain('data-story-media-box');
    const style = expectEnvelopeOnPlateau(html, CARDED);
    // Coins de 22 À L’ÉCRAN, comme le v3 : le rayon posé est compensé par l’échelle.
    expect(px(style, 'border-radius') * CARDED.scale).toBeCloseTo(22, 5);
    // L’image reste DANS la boîte, en `inset-0` relatif à celle-ci.
    expect(html.indexOf('data-story-media-box')).toBeLessThan(html.indexOf('<img'));
    expect(html).toContain('<img');
    expect(html).toContain('absolute inset-0');
  });

  test('free : l’appui long / le plein écran passe en plein bord sur les mêmes bornes, sans branche v1', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="image/jpeg" framing={FREE} />);

    const style = expectEnvelopeOnPlateau(html, FREE);
    expect(style.transform).toBe('translateY(0px) scale(1)');
    expect(px(style, 'border-radius')).toBe(0);
    // Même canvas intrinsèque que la carte : seule la transformation change.
    expect(px(style, 'left')).toBeCloseTo(CARDED.canvas.x, 5);
    expect(px(style, 'top')).toBeCloseTo(CARDED.canvas.y, 5);
    expect(px(style, 'width')).toBeCloseTo(CARDED.canvas.width, 5);
    expect(px(style, 'height')).toBeCloseTo(CARDED.canvas.height, 5);
  });

  test('égalité v1/v3 : l’enveloppe v1 est, champ à champ, la boîte de `readerCardBoxStyle` du même cadrage', async () => {
    /* Dynamique, comme dans `framing.test.ts` : l’absence du helper fait
       échouer CE témoin, pas le chargement du fichier. */
    const module = await import('@/lib/stories/framing');
    const candidate = (module as unknown as { readonly readerCardBoxStyle?: unknown }).readerCardBoxStyle;
    expect(typeof candidate).toBe('function');
    const readerCardBoxStyle = candidate as (framing: ReaderCardFraming) => CSSProperties;
    const framing = readerCardFraming({ viewport: IPHONE, safeTop: 47, presentation: 'carded' });
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="image/jpeg" framing={framing} />);
    const box = readerCardBoxStyle(framing);
    /* React sérialise un `0` numérique sans unité (`left:0`, jamais `0px`). */
    const cssValue = (value: string | number | undefined): string => (typeof value === 'number' ? (value === 0 ? '0' : `${value}px`) : String(value));

    expect(envelopeStyle(html)).toEqual({
      position: cssValue(box.position),
      left: cssValue(box.left),
      top: cssValue(box.top),
      width: cssValue(box.width),
      height: cssValue(box.height),
      transform: cssValue(box.transform),
      'transform-origin': cssValue(box.transformOrigin),
      transition: cssValue(box.transition),
      'border-radius': cssValue(box.borderRadius),
      overflow: cssValue(box.overflow),
    });
  });

  test('une story VIDÉO se pose dans la même boîte, muette, en boucle et plein cadre dans celle-ci', () => {
    const html = renderToStaticMarkup(
      <StoryMediaLayer {...props} mimeType="video/mp4" mediaSrc="https://gate.meeshy.me/story.mp4" framing={CARDED} />,
    );

    expectEnvelopeOnPlateau(html, CARDED);
    expect(html.indexOf('data-story-media-box')).toBeLessThan(html.indexOf('<video'));
    expect(html).toContain('<video');
    expect(html).toContain('https://gate.meeshy.me/story.mp4');
    expect(html).toContain('muted');
    expect(html).toContain('playsInline');
    expect(html).toContain('loop');
    expect(html).not.toContain('<img');
  });

  test('une story de TEXTE : fond et légende Prisme centrés DANS la boîte, pas dans le conteneur plein écran', () => {
    const html = renderToStaticMarkup(
      <StoryMediaLayer {...props} showsMedia={false} hasMedia={false} caption={{ text: 'Bonjour', language: 'fr' }} framing={CARDED} />,
    );

    expectEnvelopeOnPlateau(html, CARDED);
    expect(html.indexOf('data-story-media-box')).toBeLessThan(html.indexOf('Bonjour'));
    expect(html).toContain('Bonjour');
    expect(html).toContain('lang="fr"');
    // Le fond calculé (`storyEffects.background`) voyage avec le repli.
    expect(html).toContain('background:#112233');
  });

  test('média indisponible : l’état dessiné se pose dans la boîte, fond conservé', () => {
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} showsMedia={false} mimeType="video/mp4" framing={CARDED} />);

    expectEnvelopeOnPlateau(html, CARDED);
    expect(html.indexOf('data-story-media-box')).toBeLessThan(html.indexOf('Média indisponible'));
    expect(html).toContain('Média indisponible');
    expect(html).toContain('background:#112233');
    expect(html).not.toContain('<video');
  });

  test('un viewport non mesuré (0×0) ⇒ boîte identité sans `NaN`, comme le v3', () => {
    const framing = readerCardFraming({ viewport: { width: 0, height: 0 }, safeTop: 0, presentation: 'carded' });
    const html = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="image/jpeg" framing={framing} />);

    const style = expectEnvelopeOnPlateau(html, framing);
    expect(style.transform).toBe('translateY(0px) scale(1)');
    expect(px(style, 'border-radius')).toBe(0);
    expect(html).not.toContain('NaN');
  });

  test('sans cadrage fourni : aucune enveloppe, le rendu actuel des montages directs est conservé', () => {
    const image = renderToStaticMarkup(<StoryMediaLayer {...props} mimeType="image/jpeg" />);
    expect(image).not.toContain('data-story-media-box');
    expect(image).toContain('<img');

    const text = renderToStaticMarkup(
      <StoryMediaLayer {...props} showsMedia={false} hasMedia={false} caption={{ text: 'Bonjour', language: 'fr' }} />,
    );
    expect(text).not.toContain('data-story-media-box');
    expect(text).toContain('Bonjour');
    expect(text).toContain('lang="fr"');
  });
});
