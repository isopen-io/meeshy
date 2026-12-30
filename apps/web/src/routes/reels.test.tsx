import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import ReelImages from '@/components/reel-images';
import { ReelPage } from '@/components/reel-page';
import { REEL_MARKET_IMAGES, REEL_RANK2_ES, REEL_SCENE_LOOP, REEL_STUDIO, REEL_SUNSET_EN, REEL_VOICE } from '@/lib/api/fixtures-reels';
import type { MySoundsDeps } from '@/lib/api/my-sounds';
import type { FeedPost } from '@/lib/api/feed-pages';
import type { ProtectedMediaDeps } from '@/lib/api/protected-media';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { reelStageOf } from '@/lib/reels/scene';
import { scriptedGateway } from '@/test-support/scripted-transport';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { showsFloatingMenus } from '@/lib/view/floating-gate';
import { ROUTES } from '@/routes/route-table';

import type { PostMenuHost } from '@/components/feed-post-menu';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadSceneExportCatalog } from '@/lib/i18n-scene-export-catalog';

import { ReelsBackButton, ReelsEmpty, ReelsFailure, ReelsFrame, ReelsMoreMenu, ReelsSkeleton } from './reels';

/**
 * LE LECTEUR DES RÉELS, RENDU (#6457) — `renderToStaticMarkup`, même méthode que
 * `feed.test.tsx` : chaque état est un composant PUR, chaque page un réel. Les
 * effets (lecture, défilement) sont mesurés ailleurs — `use-reel-playback.test.tsx`
 * et `scripts/check-reels.mjs`.
 */
const NOW = new Date('2026-09-14T09:00:00.000Z');
const modelOf = (post: FeedPost, preferredLanguages: readonly string[] = ['fr']) => resolveFeedCardModel(post, { preferredLanguages, now: NOW });

const page = (post: FeedPost, overrides: Partial<Parameters<typeof ReelPage>[0]> = {}) =>
  renderToStaticMarkup(
    <ReelPage
      model={modelOf(post)}
      index={0}
      count={6}
      mode="active"
      soundOn={false}
      language="fr"
      preferredLanguages={['fr']}
      onToggleSound={() => undefined}
      onGesture={() => undefined}
      onShare={() => undefined}
      onSoundBlocked={() => undefined}
      {...overrides}
    />,
  );

describe('/reels — une adresse, plein écran, sans disques flottants', () => {
  test('la route est déclarée, et découpée à la demande', () => {
    expect(ROUTES.reels.pattern).toBe('/reels');
  });

  test('les menus flottants ne sont PAS montés sur les Réels (plein écran immersif)', () => {
    expect(showsFloatingMenus('reels')).toBe(false);
  });
});

describe('ReelPage — un réel VIDÉO', () => {
  test('se nomme par son auteur et sa place dans le fil', () => {
    const html = page(REEL_STUDIO, { index: 1 });
    expect(html).toContain('<article');
    expect(html).toContain('aria-label="Réel de Nadia Benali, 2 sur 6"');
    expect(html).toContain('data-reel="reel-studio"');
  });

  test('le réel visible monte son lecteur, en ligne, en boucle, sans recadrer la vidéo', () => {
    const html = page(REEL_STUDIO, { mode: 'active' });
    expect(html).toContain('<video');
    expect(html).toContain('playsInline');
    expect(html).toContain('loop');
    expect(html).toContain('object-contain');
  });

  test('un réel voisin garde son lecteur prêt ; un réel HORS FENÊTRE n’en a aucun, seulement son affiche', () => {
    expect(page(REEL_STUDIO, { mode: 'near' })).toContain('<video');
    const far = page(REEL_STUDIO, { mode: 'far' });
    expect(far).not.toContain('<video');
    expect(far).toContain('data-reel-poster');
  });

  test('N±1 décode sa première image avant le balayage (`preload="auto"`), N±2 reste monté sans rien charger, sous son affiche (#9702, #11308)', () => {
    const near = page(REEL_STUDIO, { mode: 'near' });
    expect(near).toContain('<video');
    expect(near).toContain('preload="auto"');
    const warm = page(REEL_STUDIO, { mode: 'warm' });
    expect(warm).toContain('<video');
    expect(warm).toContain('preload="none"');
    expect(warm).toMatch(/<video[^>]*poster="[^"]+"/);
  });

  test('le rail : j’aime et enregistrer sont des BASCULES qui disent leur état, partager un geste simple', () => {
    const html = page(REEL_SUNSET_EN);
    expect(html).toContain('data-reel-gesture="like"');
    expect(html).toMatch(/data-reel-gesture="like"[^>]*aria-pressed="false"/);
    expect(html).toMatch(/data-reel-gesture="bookmark"[^>]*aria-pressed="true"/);
    expect(html).toContain('data-reel-gesture="share"');
    expect(html).toContain('J’aime');
    expect(html).toContain('Enregistrer');
    expect(html).toContain('aria-label="Envoyer"');
  });

  test('le son se commande depuis le rail et dit ce que le geste fera', () => {
    expect(page(REEL_STUDIO, { soundOn: false })).toContain('aria-label="Activer le son"');
    expect(page(REEL_STUDIO, { soundOn: true })).toContain('aria-label="Couper le son"');
  });

  test('un tap sur la scène met en pause ou relance — le contrôle existe parce qu’il a un effet', () => {
    expect(page(REEL_STUDIO)).toContain('aria-label="Lire le réel"');
  });
});

/**
 * COMMENTER ET REPARTAGER (#6484) — miroir `ReelActionRail.swift:23-111` :
 * aimer · commenter · enregistrer · repartager · « … » (web : partager, son).
 * Les DEUX gestes n'existent que si l'écran les OFFRE (`onComment`/`onRepost`
 * non `undefined`) — même garde que `CommentThread.canWrite`, loi 4 : un
 * visiteur anonyme n'a ni l'un ni l'autre, la passerelle exigeant
 * `registeredUser` sur les deux routes.
 */
describe('ReelPage — commenter et repartager depuis le rail (#6484)', () => {
  test('absents tant que l’écran ne les offre pas (visiteur anonyme)', () => {
    const html = page(REEL_SUNSET_EN);
    expect(html).not.toContain('data-reel-gesture="comment"');
    expect(html).not.toContain('data-reel-gesture="repost"');
  });

  test('offerts par l’écran : présents, avec leur compte et leur libellé', () => {
    const html = page(REEL_SUNSET_EN, { onComment: () => undefined, onRepost: () => undefined });
    expect(html).toContain('data-reel-gesture="comment"');
    expect(html).toContain('data-reel-gesture="repost"');
    expect(html).toContain('Commenter');
    expect(html).toContain('Repartager');
  });

  test('un réel de SANG n’offre pas « repartager », même quand l’écran sait repartager (#14501, RG-18)', () => {
    const html = page({ ...REEL_SUNSET_EN, visibility: 'BLOOD' }, { onComment: () => undefined, onRepost: () => undefined });
    expect(html).toContain('data-reel-gesture="comment"');
    expect(html).not.toContain('data-reel-gesture="repost"');
  });

  test('un réel de Proches reste repartageable (vers les Proches ou le Sang)', () => {
    const html = page({ ...REEL_SUNSET_EN, visibility: 'CLOSE' }, { onComment: () => undefined, onRepost: () => undefined });
    expect(html).toContain('data-reel-gesture="repost"');
  });

  test('l’ORDRE du rail suit iOS : j’aime · commenter · enregistrer · repartager · partager · son', () => {
    const html = page(REEL_STUDIO, { onComment: () => undefined, onRepost: () => undefined, soundOn: true });
    const order = ['like', 'comment', 'bookmark', 'repost', 'share', 'sound'].map((gesture) =>
      html.indexOf(`data-reel-gesture="${gesture}"`),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  test('repartagé ⇒ `aria-pressed="true"` et la teinte `var(--color-ok)`, jamais défait (append-only)', () => {
    const html = page({ ...REEL_SUNSET_EN, isRepostedByMe: true }, { onComment: () => undefined, onRepost: () => undefined });
    expect(html).toMatch(/data-reel-gesture="repost"[^>]*aria-pressed="true"/);
    expect(html).toContain('var(--color-ok)');
  });

  test('pas encore repartagé ⇒ `aria-pressed="false"`, blanc', () => {
    const html = page(REEL_SUNSET_EN, { onComment: () => undefined, onRepost: () => undefined });
    expect(html).toMatch(/data-reel-gesture="repost"[^>]*aria-pressed="false"/);
  });

  test('un compte à zéro ne s’affiche PAS — la règle commune des plein écrans (#8879, comme iOS)', () => {
    const html = page({ ...REEL_SUNSET_EN, commentCount: 0 }, { onComment: () => undefined, onRepost: () => undefined });
    const comment = /data-reel-gesture="comment"[\s\S]*?<\/button>/.exec(html)?.[0] ?? '';
    expect(comment).not.toContain('data-viewer-count');
    expect(comment).toContain('aria-label="Commenter"');
  });
});

/**
 * LES EFFETS DU RAIL (directive porteur 2026-10-01) — le réel partage le rail
 * de la story : le cœur posé rayonne et prend l'anneau de l'auteur, le son
 * ouvert rayonne, et chaque geste déjà fait (enregistré, repartagé, commenté)
 * porte l'anneau. `ReelActionRail.swift` le dessinait déjà (`outline`,
 * `accentHex: reel.authorColor`) ; le web ne le dessinait pas.
 */
describe('ReelPage — les effets du rail', () => {
  const button = (html: string, gesture: string): string =>
    new RegExp(`data-reel-gesture="${gesture}"[\\s\\S]*?</button>`).exec(html)?.[0] ?? '';

  test('aimé ⇒ halo et anneau ; pas aimé ⇒ ni l’un ni l’autre', () => {
    const liked = page({ ...REEL_SUNSET_EN, isLikedByMe: true });
    expect(button(liked, 'like')).toContain('data-viewer-glow');
    expect(button(liked, 'like')).toContain('data-viewer-contour');
    const idle = page({ ...REEL_SUNSET_EN, isLikedByMe: false });
    expect(button(idle, 'like')).not.toContain('data-viewer-contour');
  });

  test('enregistré et repartagé portent l’anneau du geste fait', () => {
    const html = page({ ...REEL_SUNSET_EN, isRepostedByMe: true }, { onComment: () => undefined, onRepost: () => undefined });
    expect(button(html, 'bookmark')).toContain('data-viewer-contour');
    expect(button(html, 'repost')).toContain('data-viewer-contour');
    expect(button(html, 'share')).not.toContain('data-viewer-contour');
  });

  test('le son ouvert rayonne ; coupé, il s’éteint', () => {
    expect(button(page(REEL_STUDIO, { soundOn: true }), 'sound')).toContain('data-viewer-glow');
    expect(button(page(REEL_STUDIO, { soundOn: false }), 'sound')).not.toContain('data-viewer-glow');
  });
});

/**
 * #8601 — QUAND ON COMMENTE, LE CHROME DU RÉEL CÈDE LA PLACE. La feuille de
 * commentaires s'ouvrait sous un bouton retour, une identité, une légende et
 * un rail toujours peints (le pager n'était qu'`inert`) : la loi unique
 * `chromeYields` (`lib/view/chrome-yields.ts`) les efface ENSEMBLE, le média
 * reste.
 */
describe('le chrome du réel cède à la feuille (#8601)', () => {
  test('feuille ouverte : identité, légende et rail s’effacent, inertes — le média reste', () => {
    const html = page(REEL_SUNSET_EN, { onComment: () => undefined, chromeHidden: true });
    expect(html).toMatch(/data-reel-chrome=""[^>]*data-chrome-yields="hidden"|data-chrome-yields="hidden"[^>]*data-reel-chrome=""/);
    expect(html).toMatch(/<div[^>]*data-reel-chrome=""[^>]*inert=""|<div[^>]*inert=""[^>]*data-reel-chrome=""/);
    expect(html).toContain('data-reel-media="video"');
  });

  test('feuille fermée : tout est là, atteignable', () => {
    const html = page(REEL_SUNSET_EN, { onComment: () => undefined });
    expect(html).toContain('data-chrome-yields="shown"');
    expect(html).not.toMatch(/data-reel-chrome=""[^>]*inert=""/);
  });

  test('le bouton retour cède aussi — invisible ⇒ intouchable', () => {
    const hidden = renderToStaticMarkup(<ReelsBackButton language="fr" onBack={() => undefined} hidden />);
    expect(hidden).toContain('data-chrome-yields="hidden"');
    expect(hidden).toMatch(/inert=""/);
    const shown = renderToStaticMarkup(<ReelsBackButton language="fr" onBack={() => undefined} />);
    expect(shown).toContain('data-chrome-yields="shown"');
  });
});

describe('ReelPage — la légende passe par le Prisme', () => {
  test('rang 1 : original anglais, traduction française servie, dans sa langue', () => {
    const html = page(REEL_SUNSET_EN);
    expect(html).toContain('L’heure dorée sur le port, avec le son.');
    expect(html).not.toContain('Golden hour');
    expect(html).toContain('lang="fr"');
  });

  test('rang 2 : aucune traduction française, l’anglais est servi — jamais l’espagnol', () => {
    const html = renderToStaticMarkup(
      <ReelPage
        model={modelOf(REEL_RANK2_ES, ['fr', 'en'])}
        index={0}
        count={1}
        mode="active"
        soundOn={false}
        language="fr"
        preferredLanguages={['fr', 'en']}
        onToggleSound={() => undefined}
        onGesture={() => undefined}
        onShare={() => undefined}
        onSoundBlocked={() => undefined}
      />,
    );
    expect(html).toContain('Rehearsal starts at eight sharp.');
    expect(html).not.toContain('El ensayo');
  });
});

describe('ReelPage — les autres compositions d’un réel', () => {
  /* LES IMAGES SONT À LA DEMANDE (revue-correction #6484, motif D-54 —
     `budgets.json › reels` ne monte pas) : la page d'un réel d'images peint
     son AFFICHE — la première image — tant que le chunk `reel-images` n'est
     pas là, exactement comme un réel composé (`ReelSceneStage`). La galerie
     elle-même se prouve sur son composant, et sa résolution client plus bas. */
  test('un réel d’IMAGES peint son affiche d’abord, sans lecteur ni commande de son', () => {
    const html = page(REEL_MARKET_IMAGES);
    expect(page(REEL_MARKET_IMAGES, { mode: 'far' })).toContain('data-reel-poster');
    expect(html).not.toContain('<video');
    expect(html).toMatch(/data-reel-(poster|images)/);
    expect(html).not.toContain('Activer le son');
    expect(html).not.toContain('Lire le réel');
  });

  test('des IMAGES se parcourent, chacune nommée', () => {
    const stage = reelStageOf(modelOf(REEL_MARKET_IMAGES));
    const images = stage.kind === 'images' ? stage.images : [];
    const html = renderToStaticMarkup(<ReelImages images={images} language="fr" />);
    expect(images.length).toBe(2);
    expect(html).toContain('data-reel-images');
    expect(html).toContain('alt="Image 1 sur 2"');
    expect(html).toContain('alt="Image 2 sur 2"');
  });

  test('un réel AUDIO monte un lecteur sonore et sa commande de son', () => {
    const html = page(REEL_VOICE);
    expect(html).toContain('<audio');
    expect(html).toContain('Activer le son');
  });
});

describe('les états du lecteur sont DESSINÉS, jamais un écran noir muet', () => {
  test('chargement : un décor, et une annonce', () => {
    const html = renderToStaticMarkup(<ReelsSkeleton language="fr" />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('Chargement des réels');
  });

  test('vide : le dit en une ligne', () => {
    const html = renderToStaticMarkup(<ReelsEmpty language="fr" />);
    expect(html).toContain('Aucun réel pour le moment');
    expect(html).not.toContain('apparaîtront ici');
  });

  test('erreur en ligne : le motif et « Réessayer » à 44 px', () => {
    const html = renderToStaticMarkup(<ReelsFailure language="fr" online onRetry={() => undefined} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Impossible de charger les réels');
    expect(html).toContain('Réessayer');
    expect(html).toContain('btn-primary');
  });

  test('hors ligne à cache froid : la coupure, et aucune promesse de réels déjà chargés', () => {
    const html = renderToStaticMarkup(<ReelsFailure language="fr" online={false} onRetry={() => undefined} />);
    expect(html).toContain('Hors ligne');
    expect(html).toContain('Les réels se chargeront dès le retour du réseau.');
    expect(html).not.toContain('Impossible de charger');
  });

  test('le retour est nommé et atteignable (44 px)', () => {
    const html = renderToStaticMarkup(<ReelsBackButton language="fr" onBack={() => undefined} />);
    expect(html).toContain('aria-label="Retour"');
    expect(html).toContain('size-11');
  });
});

/**
 * « RETOUR » EST LE PREMIER CONTRÔLE DU LECTEUR (#6498) — rendu APRÈS le fil,
 * il fallait traverser la scène et le rail de chaque réel monté pour
 * l'atteindre au clavier ou au lecteur d'écran (28 tabulations pour six réels,
 * mesuré). Sa place à l'écran est absolue : l'ordre du document ne la change pas.
 */
describe('le cadre du lecteur', () => {
  test('« Retour » précède le fil dans l’ordre du document', () => {
    const html = renderToStaticMarkup(
      <ReelsFrame language="fr" onBack={() => undefined} announcement="">
        <div data-reels-pager="" />
      </ReelsFrame>,
    );
    const retour = html.indexOf('data-reels-back');
    expect(retour).toBeGreaterThan(-1);
    expect(retour).toBeLessThan(html.indexOf('data-reels-pager'));
  });
});

/**
 * T7 (#6903) — un réel COMPOSÉ (`REEL_SCENE_LOOP`) se rejoue comme sa scène,
 * jamais comme une vidéo brute. `renderToStaticMarkup` (SSR, SYNCHRONE) ne
 * résout JAMAIS un chunk chargé À LA DEMANDE (`lazy`) : la scène y rend le
 * FALLBACK `Suspense` (`ReelPoster`) — ce que ces témoins prouvent est donc
 * la DÉCISION prise en amont du chunk (la scène gagne sur le média, jamais
 * de `<video>` brut ; le rail son suit `sceneHasControllableSound`, calculé
 * par `ReelPage` lui-même, hors du `Suspense`). La résolution RÉELLE du
 * chunk (`data-reel-scene` apparaissant après le chargement) est prouvée en
 * rendu CLIENT ci-dessous.
 */
describe('ReelPage — un réel COMPOSÉ (#6903)', () => {
  test('mode="active" ⇒ jamais data-reel-media="video" (la scène gagne, même en attendant son chunk)', () => {
    const html = page(REEL_SCENE_LOOP, { mode: 'active' });
    expect(html).toContain('data-reel-poster');
    // #9698 — le son de fond d'une scène se coupe par la NOTE de son crédit
    // (chargé à la demande) : le rail ne porte plus de baffle pour lui.
    expect(html).not.toContain('Activer le son');
    expect(html).not.toContain('data-reel-media="video"');
  });

  test('mode="far" ⇒ data-reel-poster (jamais le chunk du moteur chargé)', () => {
    const html = page(REEL_SCENE_LOOP, { mode: 'far' });
    expect(html).toContain('data-reel-poster');
  });

  test('un réel à scène SANS son (fond muet, aucun `sound`) ⇒ pas de bouton son (loi 4)', () => {
    const silent: FeedPost = {
      ...REEL_SCENE_LOOP,
      id: 'reel-scene-silent',
      storyEffects: {
        v: 3,
        scenes: [
          {
            id: 's1',
            objects: [
              {
                id: 'bg1',
                kind: 'media',
                anchor: { t: 'free', x: 0.5, y: 0.5 },
                plane: 'bg',
                z: 0,
                transform: { scale: 1, rotation: 0, opacity: 1 },
                payload: { postMediaId: 'media-reel-scene-video', mediaType: 'video/webm', muted: true },
              },
            ],
          },
        ],
      },
    };
    const html = page(silent, { mode: 'active' });
    expect(html).not.toContain('Activer le son');
    expect(html).not.toContain('Couper le son');
  });

  test('la légende passe par le Prisme comme avant', () => {
    const html = page(REEL_SCENE_LOOP, { mode: 'active' });
    expect(html).toContain('data-reel-caption');
    expect(html).toContain('lang="fr"');
    expect(html).toContain('Boucle de fin de répétition');
  });
});

/**
 * T7 bis (#6903) — LA RÉSOLUTION RÉELLE DU CHUNK : rendu CLIENT
 * (`createRoot` + `act`, motif `reel-scene-stage.test.tsx`), happy-dom
 * enregistré et libéré POUR CE SEUL bloc — les témoins `renderToStaticMarkup`
 * ci-dessus n'en ont pas besoin.
 */
describe('ReelPage — un réel COMPOSÉ, la scène apparaît une fois son chunk résolu (T7 bis, #6903)', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(async () => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    await import('@/components/scene-player');
    await import('@/components/reel-scene-stage');
  });

  afterAll(async () => {
    await act(async () => {});
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  test('mode="active" ⇒ data-reel-scene apparaît, jamais un <video data-reel-media>', async () => {
    const container = window.document.createElement('div');
    window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ReelPage
          model={modelOf(REEL_SCENE_LOOP)}
          index={0}
          count={1}
          mode="active"
          soundOn={false}
          language="fr"
          preferredLanguages={['fr']}
          onToggleSound={() => undefined}
          onGesture={() => undefined}
          onShare={() => undefined}
          onSoundBlocked={() => undefined}
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(container.querySelector('[data-reel-scene]')).not.toBeNull();
    expect(container.querySelector('[data-reel-media]')).toBeNull();
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  /**
   * # LE RAIL SON D'UNE PISTE QUE PERSONNE N'ENTENDRA (#7015, seconde revue)
   *
   * `playable` écarte déjà le bouton son d'une scène MUETTE — « loi 4 », dit
   * son commentaire. Mais il l'écarte d'après `sceneHasControllableSound`,
   * qui est STRUCTUREL : il répond d'après ce que le DOCUMENT déclare et ne
   * sait rien du transport. `REEL_SCENE_LOOP` a un fond vidéo `muted: true`
   * et une piste ÉLUE : dès que cette piste est servie par la route
   * AUTHENTIFIÉE et refusée (401 — le défaut d'origine de #7015),
   * `BackgroundTrackAudio` ne monte AUCUN `<audio>` et le rail son restait
   * là. On tape, et il ne se passe JAMAIS rien — le contrôle inerte que
   * `playable` prétend justement écarter.
   *
   * Le second témoin est le garde-fou : rendre le fond vidéo AUDIBLE remet un
   * son à couper, donc le rail. Fermer sur le seul « la piste est refusée »
   * retirerait un contrôle qui a, lui, un effet.
   */
  const SON_PROTEGE = '/api/v1/static/d0bf39b7-cd47-4e70-8f1c-34b2d9b5ee4b.m4a';
  const depsRefus = (): ProtectedMediaDeps => ({
    credential: () => ({ kind: 'registered', token: 'jeton-de-test' }),
    fetchImpl: async () => new Response('', { status: 401 }),
    createObjectURL: () => 'blob:meeshy/jamais',
    revokeObjectURL: () => {},
  });
  /** LE MÊME réel, dont la seule piste passe par la route authentifiée. */
  const reelPisteProtegee = (audibleVideo: boolean): FeedPost => ({
    ...REEL_SCENE_LOOP,
    id: `reel-scene-protege-${audibleVideo ? 'video' : 'muet'}`,
    media: (REEL_SCENE_LOOP.media ?? []).map((m) => (m.mimeType?.startsWith('audio/') === true ? { ...m, fileUrl: SON_PROTEGE } : m)),
    ...(audibleVideo
      ? {
          storyEffects: JSON.parse(
            JSON.stringify(REEL_SCENE_LOOP.storyEffects).replaceAll('"muted":true', '"muted":false'),
          ) as FeedPost['storyEffects'],
        }
      : {}),
  });

  const railSonApresRefus = (audibleVideo: boolean): Promise<Element | null> => railSon(reelPisteProtegee(audibleVideo));

  async function railSon(post: FeedPost, soundDeps?: MySoundsDeps): Promise<Element | null> {
    const container = window.document.createElement('div');
    window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ReelPage
          model={modelOf(post)}
          index={0}
          count={1}
          mode="active"
          soundOn={false}
          language="fr"
          preferredLanguages={['fr']}
          onToggleSound={() => undefined}
          onGesture={() => undefined}
          onShare={() => undefined}
          onSoundBlocked={() => undefined}
          mediaDeps={depsRefus()}
          {...(soundDeps === undefined ? {} : { soundDeps })}
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    const rail = container.querySelector('[data-reel-gesture="sound"]');
    act(() => {
      root.unmount();
    });
    container.remove();
    return rail;
  }

  const reelBibliotheque = (): FeedPost => {
    const effects = JSON.parse(JSON.stringify(REEL_SCENE_LOOP.storyEffects)) as Record<string, unknown>;
    return {
      ...REEL_SCENE_LOOP,
      id: 'reel-scene-bibliotheque',
      media: (REEL_SCENE_LOOP.media ?? []).filter((media) => media.mimeType?.startsWith('audio/') !== true),
      storyEffects: { ...effects, sound: { source: { t: 'library', soundId: 'lib-1' }, volume: 1 } } as FeedPost['storyEffects'],
    };
  };

  test('un son de BIBLIOTHÈQUE se coupe dès que la passerelle a donné son adresse', async () => {
    const { deps } = scriptedGateway({
      'GET /api/v1/sounds/lib-1': { ok: true, status: 200, data: { id: 'lib-1', title: 'Pluie', fileUrl: 'https://cdn.example.org/pluie.m4a' } },
    });
    expect((await railSon(reelBibliotheque(), deps)) === null).toBe(false);
  });

  test('un son de BIBLIOTHÈQUE retiré (410) n’a pas de bouton', async () => {
    const { deps } = scriptedGateway({ 'GET /api/v1/sounds/lib-1': { ok: false, status: 410, error: 'Sound was removed from the library' } });
    expect((await railSon(reelBibliotheque(), deps)) === null).toBe(true);
  });

  test('une piste PROTÉGÉE refusée, fond vidéo MUET ⇒ aucun rail son (jamais un contrôle inerte, loi 4)', async () => {
    expect(await railSonApresRefus(false)).toBeNull();
  });

  test('CONTRASTE — piste refusée MAIS fond vidéo AUDIBLE ⇒ le rail son RESTE : ce son-là joue', async () => {
    expect(await railSonApresRefus(true)).not.toBeNull();
  });
});

/**
 * COMMENTER ET REPARTAGER ONT UN EFFET (#6484, loi 4 — revue-correction). Les
 * témoins de rendu ci-dessus prouvent que les deux boutons EXISTENT ; aucun ne
 * prouvait qu'ils FONT quelque chose : un `onPress` débranché passait au vert.
 * Le réel est monté en fenêtre `far` (affiche seule) — le rail n'en dépend pas,
 * et aucun lecteur média ne s'ouvre pour rien.
 */
describe('ReelPage — le rail agit : commenter et repartager appellent l’écran (#6484)', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(() => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(async () => {
    await act(async () => {});
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  test('un réel d’IMAGES en fenêtre active monte sa galerie une fois son chunk résolu', async () => {
    await import('@/components/reel-images');
    const container = window.document.createElement('div');
    window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <ReelPage
          model={modelOf(REEL_MARKET_IMAGES)}
          index={0}
          count={1}
          mode="active"
          soundOn={false}
          language="fr"
          preferredLanguages={['fr']}
          onToggleSound={() => undefined}
          onGesture={() => undefined}
          onShare={() => undefined}
          onSoundBlocked={() => undefined}
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(container.querySelectorAll('[data-reel-images] img').length).toBe(2);
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  test('un tap sur « Commenter » puis sur « Repartager » remet CE réel à l’écran, une fois chacun', () => {
    const calls: string[] = [];
    const container = window.document.createElement('div');
    window.document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <ReelPage
          model={modelOf(REEL_SUNSET_EN)}
          index={0}
          count={1}
          mode="far"
          soundOn={false}
          language="fr"
          preferredLanguages={['fr']}
          onToggleSound={() => undefined}
          onGesture={() => undefined}
          onShare={() => undefined}
          onSoundBlocked={() => undefined}
          onComment={(postId) => calls.push(`comment:${postId}`)}
          onRepost={(postId) => calls.push(`repost:${postId}`)}
        />,
      );
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-reel-gesture="comment"]')?.click();
    });
    act(() => {
      container.querySelector<HTMLButtonElement>('[data-reel-gesture="repost"]')?.click();
    });
    expect(calls).toEqual([`comment:${REEL_SUNSET_EN.id}`, `repost:${REEL_SUNSET_EN.id}`]);
    act(() => {
      root.unmount();
    });
    container.remove();
  });
});

/**
 * **LE CHROME COMMUN DES PLEIN ÉCRANS** (#8879, `docs/product/visionneuse-plein-ecran.md`)
 * — le réel rend SORTIE, RÉPONSE et RÉACTION par les primitives que la story et
 * le média de conversation rendent aussi (`viewer-chrome.tsx`), et chaque geste
 * appelle le rappel qui EXISTAIT déjà : aucun nouveau chemin de données.
 */
describe('ReelPage et son cadre — le chrome commun des visionneuses (#8879)', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(() => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterAll(async () => {
    await act(async () => {});
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  const mountNode = (node: React.ReactElement) => {
    const container = window.document.createElement('div');
    window.document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(node);
    });
    return {
      container,
      unmount: () => {
        act(() => {
          root.unmount();
        });
        container.remove();
      },
    };
  };

  const reelPage = (overrides: Partial<Parameters<typeof ReelPage>[0]> = {}) => (
    <ReelPage
      model={modelOf(REEL_SUNSET_EN)}
      index={0}
      count={1}
      mode="far"
      soundOn={false}
      language="fr"
      preferredLanguages={['fr']}
      onToggleSound={() => undefined}
      onGesture={() => undefined}
      onShare={() => undefined}
      onSoundBlocked={() => undefined}
      {...overrides}
    />
  );

  test('le rail ouvre la feuille de commentaires de CE réel, et aucune capsule de réponse ne le double (iOS n’en a pas)', () => {
    const calls: string[] = [];
    const view = mountNode(reelPage({ onComment: (postId) => calls.push(postId) }));
    expect(view.container.querySelector('[data-viewer-reply]')).toBeNull();
    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-reel-gesture="comment"]')?.click();
    });
    expect(calls).toEqual([REEL_SUNSET_EN.id]);
    view.unmount();
  });

  test('loi 4 — un visiteur qui ne peut pas écrire n’a pas de bouton « Commenter »', () => {
    const view = mountNode(reelPage());
    expect(view.container.querySelector('[data-viewer-reply]')).toBeNull();
    expect(view.container.querySelector('[data-reel-gesture="comment"]')).toBeNull();
    view.unmount();
  });

  test('réagir appelle le geste existant, une fois, avec l’identité du réel — depuis le rail commun', () => {
    const gestures: string[] = [];
    const view = mountNode(reelPage({ onGesture: (postId, kind) => gestures.push(`${kind}:${postId}`) }));
    const like = view.container.querySelector<HTMLButtonElement>('[data-viewer-rail] [data-viewer-action="like"]');
    expect(like?.getAttribute('data-reel-gesture')).toBe('like');
    act(() => {
      like?.click();
    });
    expect(gestures).toEqual([`like:${REEL_SUNSET_EN.id}`]);
    view.unmount();
  });

  test('l’auteur reste EN BAS avec la légende (divergence admise : le pager vertical), sur une ligne d’identité commune', () => {
    const view = mountNode(reelPage());
    const caption = view.container.querySelector('[data-viewer-bottom-bar] [data-viewer-caption]');
    expect(caption?.querySelector('[data-viewer-identity]')).not.toBeNull();
    expect(caption?.querySelector('[data-reel-caption]')).not.toBeNull();
    expect(view.container.querySelector('[data-viewer-top-bar]')).toBeNull();
    view.unmount();
  });

  test('« Retour » est la sortie commune : ‹ en TÊTE de barre, nommée, et elle appelle la sortie existante', () => {
    const calls: string[] = [];
    const view = mountNode(<ReelsBackButton language="fr" onBack={() => calls.push('back')} />);
    const exit = view.container.querySelector<HTMLButtonElement>('[data-reels-back]');
    expect(exit?.getAttribute('data-viewer-exit')).toBe('back');
    expect(exit?.getAttribute('aria-label')).toBe('Retour');
    expect(view.container.querySelector('[data-viewer-top-bar] > div')?.firstElementChild === exit).toBe(true);
    act(() => {
      exit?.click();
    });
    expect(calls).toEqual(['back']);
    view.unmount();
  });

  test('aucun noir ni blanc écrits à la main : le disque de pause, la progression et le voile sont des jetons', () => {
    const html = page(REEL_STUDIO);
    expect(html).not.toMatch(/rgba\(0, ?0, ?0/);
    expect(html).not.toMatch(/rgba\(255, ?255, ?255/);
    expect(html).toContain('var(--color-on-media-2)');
  });
});

/**
 * **LE MENU « … » DU PLEIN ÉCRAN** (#11156) — miroir `ReelMoreOptionsMenu`
 * (`ReelsPlayerView+ActionRail.swift`) : dans la barre haute, au bord de FIN,
 * les MÊMES entrées que la carte du fil (`postMenuEntries`), dont « Retirer »
 * pour la modération sur le réel d'un autre.
 */
describe('Réels — le menu « … » de la barre haute (#11156)', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  beforeAll(async () => {
    ensureHappyDomRegistered();
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    await loadInterfaceCatalog('fr');
  });

  afterAll(async () => {
    await act(async () => {});
    delete globals.IS_REACT_ACT_ENVIRONMENT;
    await releaseHappyDomIfRegistered();
  });

  const hostOf = (journal: string[], overrides: Partial<PostMenuHost> = {}): PostMenuHost => ({
    viewerId: 'u-moderateur',
    viewerModerates: true,
    onCopyText: (text) => journal.push(`copy:${text}`),
    onPin: (id) => journal.push(`pin:${id}`),
    onEdit: () => Promise.resolve('done'),
    onDelete: (id) => journal.push(`delete:${id}`),
    onRemove: (id, reason) => journal.push(`remove:${id}:${reason}`),
    onReport: (id, reason) => journal.push(`report:${id}:${reason}`),
    ...overrides,
  });

  const mountBar = (menu: PostMenuHost) => {
    const container = window.document.createElement('div');
    window.document.body.appendChild(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        <ReelsBackButton
          language="fr"
          onBack={() => undefined}
          trailing={<ReelsMoreMenu model={modelOf(REEL_SUNSET_EN)} menu={menu} onShare={() => undefined} onGesture={() => undefined} />}
        />,
      );
    });
    return {
      container,
      unmount: () => {
        act(() => root.unmount());
        container.remove();
        window.document.querySelectorAll('[role="menu"], [role="dialog"]').forEach((node) => node.remove());
      },
    };
  };

  const open = async (container: HTMLElement) => {
    act(() => container.querySelector<HTMLButtonElement>('[data-feed-post-menu]')?.click());
    await act(async () => {
      await import('@/components/publication-menu-panel');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return [...window.document.querySelectorAll<HTMLButtonElement>('[data-feed-post-action]')];
  };

  test('le « … » a le disque du retour : même cible, même face de verre des visionneuses (#21863)', () => {
    const view = mountBar(hostOf([]));
    const bar = view.container.querySelector('[data-viewer-top-bar]');
    const button = bar?.querySelector<HTMLButtonElement>('[data-feed-post-menu]');
    const back = bar?.querySelector<HTMLButtonElement>('[data-reels-back]');
    expect(button?.className).toBe(back?.className ?? 'absent');
    const disc = button?.firstElementChild;
    const backDisc = back?.firstElementChild;
    expect(disc?.hasAttribute('data-viewer-disc')).toBe(true);
    expect(disc?.className).toBe(backDisc?.className ?? 'absent');
    view.unmount();
  });

  test('le « … » est dans la barre haute, APRÈS « Retour », nommé et annoncé comme un menu', () => {
    const view = mountBar(hostOf([]));
    const bar = view.container.querySelector('[data-viewer-top-bar]');
    const button = bar?.querySelector<HTMLButtonElement>('[data-feed-post-menu]');
    expect(button?.getAttribute('aria-label')).toBe('Plus d’options');
    expect(button?.getAttribute('aria-haspopup')).toBe('menu');
    const back = bar?.querySelector('[data-reels-back]');
    expect(back !== null && button !== null && back !== undefined && button !== undefined).toBe(true);
    expect(back!.compareDocumentPosition(button!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    view.unmount();
  });

  test('modérateur, réel d’un autre : les entrées de la carte, « Retirer » avant « Signaler »', async () => {
    const view = mountBar(hostOf([]));
    const entries = await open(view.container);
    const ids = entries.map((entry) => entry.dataset.feedPostAction);
    expect(ids).toContain('open');
    /* Le rail porte « Partager » et le signet : le « … » ne les redit pas (#25982). */
    expect(ids).not.toContain('share');
    expect(ids).not.toContain('save');
    expect(ids.slice(-2)).toEqual(['remove', 'report']);
    view.unmount();
  });

  test('« Retirer » demande le motif, puis remet le réel et le motif nettoyé', async () => {
    const journal: string[] = [];
    const view = mountBar(hostOf(journal));
    const entries = await open(view.container);
    act(() => entries.find((entry) => entry.dataset.feedPostAction === 'remove')?.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const field = window.document.querySelector<HTMLTextAreaElement>('[data-content-removal-reason]');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
    act(() => {
      setter?.call(field, '  Contenu violent ');
      field?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => window.document.querySelector<HTMLButtonElement>('[data-content-removal="confirm"]')?.click());
    expect(journal).toEqual([`remove:${REEL_SUNSET_EN.id}:Contenu violent`]);
    view.unmount();
  });

  test('le rail porte la baguette : le « … » n’offre pas « Imager » une seconde fois (#21864)', async () => {
    await Promise.all([import('@/lib/export/publication-image'), loadSceneExportCatalog('fr')]);
    const view = mountBar(hostOf([]));
    const entries = await open(view.container);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const ids = [...window.document.querySelectorAll<HTMLButtonElement>('[data-feed-post-action]')].map((entry) => entry.dataset.feedPostAction);
    view.unmount();
    expect(entries.length).toBeGreaterThan(0);
    expect(ids).toContain('copyText');
    expect(ids).not.toContain('imager');
  });

  test('sans le rôle, aucun « Retirer » ; sur son propre réel, « Supprimer »', async () => {
    const lambda = mountBar(hostOf([], { viewerModerates: false }));
    expect((await open(lambda.container)).map((entry) => entry.dataset.feedPostAction)).not.toContain('remove');
    lambda.unmount();
    const own = mountBar(hostOf([], { viewerId: REEL_SUNSET_EN.author?.id ?? '' }));
    const ids = (await open(own.container)).map((entry) => entry.dataset.feedPostAction);
    expect(ids).toContain('delete');
    expect(ids).not.toContain('remove');
    own.unmount();
  });
});
