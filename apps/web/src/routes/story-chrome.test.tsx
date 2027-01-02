import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { patchPrototypes } from '@/test-support/prototype-patch';

import { StoryActionRail } from '@/components/story-action-rail';
import { ViewerExitButton } from '@/components/viewer-chrome';
import { GLYPHS } from '@/components/glyphs';
import { THREAD_MENU_GLYPHS } from '@/components/glyphs-thread-menu';
import { parseCanvasDocument } from '@/lib/canvas/document';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { resolveStoryActionRailPlan } from '@/lib/stories/action-rail';

import { StoryBottomBar, StoryTopBar } from './story-chrome';

/**
 * **LE BOUTON MUET DU LECTEUR DE STORY** — miroir de
 * `StoryViewerView+Sidebar.swift:479-509` (`speaker.slash.fill` /
 * `speaker.wave.2.fill`) : un contrôle existe s'il a un EFFET (loi 4),
 * jamais un décor.
 *
 * **CE FICHIER A CHANGÉ DE SUJET, PAS DE CONTRAT.** Le bouton vivait dans la
 * ligne AUTEUR (`SoundToggle`, `story-parts.tsx`, T10 #6899) ; l'arbitrage
 * #4508 le place en TÊTE DU RAIL (« le son est le SEUL élément du rail qui
 * décrit ce qui est en train de SE PASSER »). Les quatre témoins ci-dessous
 * sont ceux de `SoundToggle`, mot pour mot, retargetés sur son nouvel hôte —
 * un contrat mesuré ne se perd pas parce que son porteur déménage.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(() => {
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

/**
 * UN SECOND APPEL DÉMONTE LE PREMIER (#22147) — deux témoins remontent dans
 * le même test (bascule de props lue séquentiellement) : `container`/`root`,
 * réaffectés sans démonter l'ancien, laissaient le PREMIER rendu abonné pour
 * le reste du process — jusqu'à ce qu'un store global notifie un abonné qui
 * n'existe plus pour personne. `afterEach` ne voyait jamais que le DERNIER.
 */
function mount(node: React.ReactElement): HTMLDivElement {
  if (root !== undefined) act(() => root?.unmount());
  container?.remove();
  const c = window.document.createElement('div');
  window.document.body.appendChild(c);
  const r = createRoot(c);
  container = c;
  root = r;
  act(() => {
    r.render(node);
  });
  return c;
}

/** Le rail réduit à SON SEUL bouton son : la loi le garde (`hasAudibleSound`),
 * un gestionnaire l'atteint, et rien d'autre n'est branché. */
const railSon = (muted: boolean, onToggle: () => void) => (
  <StoryActionRail
    plan={resolveStoryActionRailPlan({
      storyId: 'st-1',
      isOwnStory: false,
      canReply: false,
      hasAudibleSound: true,
      commentCount: 0,
    })}
    language="fr"
    handlers={{ sound: onToggle }}
    pressed={{ sound: muted }}
  />
);

describe('le bouton MUET du rail — un effet, jamais un décor', () => {
  test('`aria-pressed` reflète `muted`, et le clic appelle `onToggle`', () => {
    let toggled = 0;
    const el = mount(railSon(true, () => (toggled += 1)));
    const button = el.querySelector('button');
    expect(button?.getAttribute('aria-pressed')).toBe('true');
    act(() => {
      button?.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    expect(toggled).toBe(1);
  });

  test('non muet : `aria-pressed="false"`', () => {
    const el = mount(railSon(false, () => {}));
    expect(el.querySelector('button')?.getAttribute('aria-pressed')).toBe('false');
  });

  test('la cible tient au moins 44×44 (dimension 5, cibles atteignables)', () => {
    const el = mount(railSon(true, () => {}));
    /* 44 de cible autour d'un disque de verre de 40 — les primitives communes
       (#8879) ; le gate navigateur mesure les pixels. */
    expect(el.querySelector<HTMLElement>('[data-story-action="sound"] > .viewer-disc.kit-btn')?.style.getPropertyValue('--kit-btn-slack')).toBe('2px');
  });

  test('LA PRISE DU GATE SURVIT AU DÉMÉNAGEMENT — `data-story-sound-toggle` est toujours là', () => {
    /* `check-story-scene.mjs` tape cette prise pour couper le son d'une
       scène ; sans elle, le gate serait VERT PAR OMISSION sur un contrôle
       devenu introuvable. */
    const el = mount(railSon(true, () => {}));
    expect(el.querySelector('[data-story-sound-toggle]')).not.toBeNull();
    expect(el.querySelector('[data-story-sound-toggle]')?.getAttribute('data-story-action')).toBe('sound');
  });

  test('un bouton BASCULE : le libellé « Muet » est CONSTANT, seul `aria-pressed` change', () => {
    const coupe = mount(railSon(true, () => {})).querySelector('button');
    expect(coupe?.getAttribute('aria-label')).toBe('Muet');
    expect(coupe?.getAttribute('aria-pressed')).toBe('true');
    const joue = mount(railSon(false, () => {})).querySelector('button');
    expect(joue?.getAttribute('aria-label')).toBe('Muet');
    expect(joue?.getAttribute('aria-pressed')).toBe('false');
  });
});

/**
 * **LE CHROME COMMUN DU LECTEUR DE STORIES** (#8879,
 * `docs/product/visionneuse-plein-ecran.md`) — fermer, réagir, répondre,
 * enregistrer : les mêmes primitives que le réel et le média de conversation,
 * et chaque geste appelle le rappel qui EXISTAIT (`closeViewer`, la réaction
 * de la story, la feuille de commentaires, la sauvegarde du rail auteur).
 */
const fullPlan = resolveStoryActionRailPlan({
  storyId: 'st-1',
  isOwnStory: false,
  canReply: true,
  hasAudibleSound: false,
  commentCount: 2,
});

const identity = { name: 'Amie Deux', initials: 'AD', profileUsername: 'amie2', time: { iso: '2026-09-30T08:00:00.000Z', label: '2 h' } } as const;

const click = (element: Element | null) =>
  act(() => {
    (element as HTMLElement | null)?.click();
  });

describe('la barre haute de la story est la barre commune des plein écrans', () => {
  const topBar = (overrides: Partial<Parameters<typeof StoryTopBar>[0]> = {}) => (
    <StoryTopBar
      authorId="author-1"
      identity={identity}
      progress={<div data-fake-progress />}
      hidden={false}
      language="fr"
      onClose={() => undefined}
      {...overrides}
    />
  );

  test('la croix est nommée dans la langue de l’interface, jamais en français pour tous (#10748)', async () => {
    await loadInterfaceCatalog('en');
    const el = mount(topBar({ language: 'en' }));
    expect(el.querySelector('[data-viewer-exit]')?.getAttribute('aria-label')).toBe('Close');
  });

  test('fermer : la croix commune, EN FIN de barre, appelle la fermeture existante', () => {
    const calls: string[] = [];
    const el = mount(topBar({ onClose: () => calls.push('close') }));
    const exit = el.querySelector('[data-viewer-exit]');
    expect(exit?.getAttribute('data-viewer-exit')).toBe('close');
    expect(exit?.getAttribute('aria-label')).toBe('Fermer');
    expect(el.querySelector('[data-viewer-top-bar] > div:last-child')?.lastElementChild === exit).toBe(true);
    click(exit);
    expect(calls).toEqual(['close']);
  });

  test('les PRISES des gates voyagent avec le dessin : en-tête, auteur, progression au-dessus de la ligne', () => {
    const el = mount(topBar());
    const header = el.querySelector('[data-story-header]');
    expect(header?.getAttribute('data-viewer-top-bar')).toBe('');
    expect(header?.getAttribute('data-story-author')).toBe('author-1');
    expect(header?.firstElementChild?.hasAttribute('data-fake-progress')).toBe(true);
  });

  test('l’identité tient sur UNE ligne : avatar, nom (vers le profil), heure', () => {
    const el = mount(topBar());
    const who = el.querySelector('[data-viewer-identity]');
    expect(who?.textContent).toContain('Amie Deux');
    expect(who?.querySelector('time')?.textContent).toBe('2 h');
    expect(who?.querySelector('a[href="/u/amie2"]')).not.toBeNull();
  });

  test('le crédit du son de fond occupe SA ligne, sous le nom et l’heure (#9678, vue `2f`)', async () => {
    await import('@/components/background-sound-credit');
    const document = parseCanvasDocument({
      v: 3,
      scenes: [
        {
          id: 's1',
          objects: [
            {
              id: 'bgsound',
              kind: 'audio',
              anchor: { t: 'free', x: 0.5, y: 0.5 },
              plane: 'bg',
              z: 0,
              transform: { scale: 1, rotation: 0, opacity: 1 },
              payload: { isBackground: true, soundId: 'snd1', name: 'Pluie', soundAuthorUsername: 'sam', mediaURL: 'a.m4a' },
            },
          ],
        },
      ],
    });
    const el = mount(topBar({ soundDocument: document }));
    for (let i = 0; i < 20 && el.querySelector('[data-sound-credit]') === null; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    const who = el.querySelector('[data-viewer-identity]');
    const sound = who?.querySelector('[data-sound-credit="credit"]');
    const nameLine = who?.querySelector('time')?.parentElement;
    expect(sound?.textContent).toContain('Pluie · @sam');
    expect(nameLine?.contains(sound ?? null)).toBe(false);
    expect(sound?.parentElement).toBe(nameLine?.parentElement ?? null);
  });

  test('la NOTE du crédit porte le muet de la story : la prise du gate, enfoncée quand le son est coupé (#9698)', async () => {
    await import('@/components/background-sound-credit');
    const document = parseCanvasDocument({
      v: 3,
      scenes: [
        {
          id: 's1',
          objects: [
            { id: 'bgsound', kind: 'audio', anchor: { t: 'free', x: 0.5, y: 0.5 }, plane: 'bg', z: 0, transform: { scale: 1, rotation: 0, opacity: 1 }, payload: { isBackground: true, mediaURL: 'a.m4a' } },
          ],
        },
      ],
    });
    const calls: string[] = [];
    const el = mount(topBar({ soundDocument: document, soundControl: { muted: true, onToggle: () => calls.push('toggle'), probe: { 'data-story-sound-toggle': '' } } }));
    for (let i = 0; i < 20 && el.querySelector('[data-sound-credit]') === null; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    const note = el.querySelector('[data-viewer-identity] [data-story-sound-toggle]');
    expect(note?.tagName).toBe('BUTTON');
    expect(note?.getAttribute('aria-pressed')).toBe('true');
    expect(note?.getAttribute('aria-label')).toBe('Réactiver le son de fond');
    click(note);
    expect(calls).toEqual(['toggle']);
  });

  test('sans scène, l’identité garde sa ligne unique, sans crédit', () => {
    const el = mount(topBar({ soundDocument: null }));
    expect(el.querySelector('[data-sound-credit]')).toBeNull();
  });

  test('masquée (appui long, feuille ouverte) la barre devient INERTE — jamais une croix invisible mais cliquable (D-90)', () => {
    const el = mount(topBar({ hidden: true }));
    const header = el.querySelector('[data-story-header]');
    expect(header?.hasAttribute('inert')).toBe(true);
    expect(header?.getAttribute('data-chrome-yields')).toBe('hidden');
  });

  test('le menu « … » : « Enregistrer » appelle la sauvegarde du rail auteur, et le menu met la lecture en pause', () => {
    const calls: string[] = [];
    const opens: boolean[] = [];
    const el = mount(topBar({ onSave: () => calls.push('save'), onOptionsOpenChange: (open) => opens.push(open) }));
    const trigger = el.querySelector('[data-story-options]');
    expect(trigger?.getAttribute('aria-haspopup')).toBe('menu');
    click(trigger);
    const item = el.querySelector('[role="menuitem"][data-viewer-menu-item="save"]');
    expect(item?.textContent).toContain('Enregistrer');
    click(item);
    expect(calls).toEqual(['save']);
    expect(opens).toEqual([true, false]);
    expect(el.querySelector('[role="menu"]:not([data-leaving])')).toBeNull();
  });

  test('le menu « … » offre « Envoyer » (#21307) et « Imager » à tout lecteur, dans l’ordre d’iOS : Envoyer, Enregistrer, Imager (#13881, #25787)', () => {
    const calls: string[] = [];
    const el = mount(topBar({
      onSave: () => calls.push('save'),
      onShare: () => calls.push('share'),
      onImager: () => calls.push('imager'),
      onRemove: () => calls.push('remove'),
    }));
    click(el.querySelector('[data-story-options]'));
    const keys = Array.from(el.querySelectorAll('[role="menuitem"]')).map((item) => item.getAttribute('data-viewer-menu-item'));
    expect(keys).toEqual(['share', 'save', 'imager', 'remove']);
    const share = el.querySelector('[role="menuitem"][data-viewer-menu-item="share"]');
    expect(share?.textContent).toContain('Envoyer');
    click(share);
    click(el.querySelector('[data-story-options]'));
    const imager = el.querySelector('[role="menuitem"][data-viewer-menu-item="imager"]');
    expect(imager?.textContent).toContain('Imager');
    click(imager);
    expect(calls).toEqual(['share', 'imager']);
  });

  test('le menu « … » range ses entrées dans les trois sections d’iOS, séparées d’un filet muet : lecture, fabrication, action (#21820)', () => {
    const el = mount(topBar({
      onToggleFullscreen: () => undefined,
      onSave: () => undefined,
      onShare: () => undefined,
      onReport: () => undefined,
    }));
    click(el.querySelector('[data-story-options]'));
    const order = Array.from(el.querySelector('[role="menu"]')?.children ?? []).map((node) => node.getAttribute('data-viewer-menu-item') ?? (node.hasAttribute('data-viewer-menu-separator') ? '—' : '?'));
    expect(order).toEqual(['fullscreen', '—', 'share', 'save', '—', 'report']);
  });

  test('« Plein écran » ouvre le menu, et son libellé dit le retour quand la session est en plein écran', () => {
    const calls: string[] = [];
    const el = mount(topBar({ onToggleFullscreen: () => calls.push('fullscreen'), onReport: () => undefined }));
    click(el.querySelector('[data-story-options]'));
    const keys = Array.from(el.querySelectorAll('[role="menuitem"]')).map((item) => item.getAttribute('data-viewer-menu-item'));
    expect(keys[0]).toBe('fullscreen');
    const entry = el.querySelector('[role="menuitem"][data-viewer-menu-item="fullscreen"]');
    expect(entry?.textContent).toContain('Plein écran');
    click(entry);
    expect(calls).toEqual(['fullscreen']);
    const inFullscreen = mount(topBar({ fullscreen: true, onToggleFullscreen: () => undefined }));
    click(inFullscreen.querySelector('[data-story-options]'));
    expect(inFullscreen.querySelector('[data-viewer-menu-item="fullscreen"]')?.textContent).toContain('Quitter le plein écran');
  });

  test('« Vues » et « Visibilité… » se posent entre « Signaler » et « Retirer », pour la modération', () => {
    const el = mount(topBar({ onReport: () => undefined, onViews: () => undefined, visibility: { label: 'Visibilité…', onSelect: () => undefined }, onRemove: () => undefined }));
    click(el.querySelector('[data-story-options]'));
    const keys = Array.from(el.querySelectorAll('[role="menuitem"]')).map((item) => item.getAttribute('data-viewer-menu-item'));
    expect(keys).toEqual(['report', 'views', 'visibility', 'remove']);
    expect(el.querySelector('[data-viewer-menu-item="visibility"]')?.textContent).toContain('Visibilité…');
    expect(el.querySelector('[data-viewer-menu-item="views"]')?.textContent).toContain('Vues');
  });

  test('sur SA story, « Enregistrer » vit au menu, comme pour tout lecteur : le rail n’en montre que l’anneau (#25787)', () => {
    const el = mount(topBar({ ownStory: true, onSave: () => undefined, onShare: () => undefined }));
    click(el.querySelector('[data-story-options]'));
    const keys = Array.from(el.querySelectorAll('[role="menuitem"]')).map((item) => item.getAttribute('data-viewer-menu-item'));
    expect(keys).toEqual(['share', 'save']);
  });

  test('« Ajouter au Kernel » suit « Enregistrer », et garde le lien (#26059)', () => {
    let kept = 0;
    const el = mount(topBar({ onSave: () => undefined, onImager: () => undefined, keep: { label: 'Ajouter au Kernel', run: () => (kept += 1) } }));
    click(el.querySelector('[data-story-options]'));
    expect(Array.from(el.querySelectorAll('[role="menuitem"]')).map((item) => item.getAttribute('data-viewer-menu-item'))).toEqual(['save', 'keep', 'imager']);
    click(el.querySelector('[data-viewer-menu-item="keep"]'));
    expect(kept).toBe(1);
  });

  test('« Enregistrer » du menu porte le tracé « télécharger », pas « archiver » (revue #7116)', () => {
    const el = mount(topBar({ onSave: () => undefined }));
    click(el.querySelector('[data-story-options]'));
    const trace = el.querySelector('[data-viewer-menu-item="save"] svg path')?.getAttribute('d');
    expect(trace).toBe(/d="([^"]+)"/.exec(GLYPHS.downloadSimple.body)?.[1]);
    expect(trace).not.toBe(/d="([^"]+)"/.exec(GLYPHS.archive.body)?.[1]);
  });

  test('« Composer » vit au menu, dans la fabrication, après Envoyer et avant Enregistrer et Imager, comme iOS (#25787)', () => {
    const calls: string[] = [];
    const el = mount(topBar({
      onShare: () => calls.push('share'),
      onCompose: () => calls.push('compose'),
      onSave: () => calls.push('save'),
      onImager: () => calls.push('imager'),
      onReport: () => undefined,
    }));
    click(el.querySelector('[data-story-options]'));
    const order = Array.from(el.querySelector('[role="menu"]')?.children ?? []).map((node) => node.getAttribute('data-viewer-menu-item') ?? (node.hasAttribute('data-viewer-menu-separator') ? '—' : '?'));
    expect(order).toEqual(['share', 'compose', 'save', 'imager', '—', 'report']);
    const compose = el.querySelector('[role="menuitem"][data-viewer-menu-item="compose"]');
    expect(compose?.textContent).toContain('Post it');
    expect(compose?.querySelector('svg path')?.getAttribute('d')).toBe(/d="([^"]+)"/.exec(THREAD_MENU_GLYPHS.notePencil.body)?.[1]);
    click(compose);
    expect(calls).toEqual(['compose']);
  });

  test('la story d’AUTRUI se signale depuis le menu, avant le retrait de la modération', () => {
    const calls: string[] = [];
    const el = mount(topBar({ onShare: () => undefined, onReport: () => calls.push('report'), onRemove: () => calls.push('remove') }));
    click(el.querySelector('[data-story-options]'));
    const keys = Array.from(el.querySelectorAll('[role="menuitem"]')).map((item) => item.getAttribute('data-viewer-menu-item'));
    expect(keys).toEqual(['share', 'report', 'remove']);
    const report = el.querySelector('[role="menuitem"][data-viewer-menu-item="report"]');
    expect(report?.textContent).toContain('Signaler');
    expect(report?.getAttribute('data-destructive')).toBe('true');
    click(report);
    expect(calls).toEqual(['report']);
  });

  test('SA story se supprime depuis le menu, en entrée destructive', () => {
    const calls: string[] = [];
    const el = mount(topBar({ ownStory: true, onShare: () => undefined, onDelete: () => calls.push('delete') }));
    click(el.querySelector('[data-story-options]'));
    const remove = el.querySelector('[role="menuitem"][data-viewer-menu-item="delete"]');
    expect(remove?.textContent).toContain('Supprimer');
    click(remove);
    expect(calls).toEqual(['delete']);
  });

  test('loi 4 — sans sauvegarde à offrir (story sans média exportable) il n’y a pas de menu', () => {
    const el = mount(topBar());
    expect(el.querySelector('[data-story-options]')).toBeNull();
  });

  test('les états d’attente gardent la MÊME croix (ViewerExitButton), pas une jumelle', () => {
    const calls: string[] = [];
    const el = mount(<ViewerExitButton exit={{ kind: 'close', label: 'Fermer', onExit: () => calls.push('close') }} />);
    expect(el.querySelector('[data-viewer-exit="close"] .viewer-disc')).not.toBeNull();
    click(el.querySelector('button'));
    expect(calls).toEqual(['close']);
  });
});

describe('la barre basse de la story : légende, rail, « Répondre… »', () => {
  const rail = (handlers: Parameters<typeof StoryActionRail>[0]['handlers']) => (
    <StoryActionRail plan={fullPlan} language="fr" handlers={handlers} />
  );
  const bottomBar = (overrides: Partial<Parameters<typeof StoryBottomBar>[0]> = {}) => (
    <StoryBottomBar
      hidden={false}
      language="fr"
      showsCaption
      content={{ text: 'Le lac, ce matin.', language: 'fr' }}
      mediaCaption={{ text: 'Brume sur l’eau', language: 'fr' }}
      rail={null}
      {...overrides}
    />
  );

  test('répondre : la capsule commune appelle l’ouverture de la feuille existante', () => {
    const calls: string[] = [];
    const el = mount(bottomBar({ onReply: () => calls.push('reply') }));
    const capsule = el.querySelector('[data-viewer-reply]');
    expect(capsule?.textContent).toContain('Écrire un commentaire');
    click(capsule);
    expect(calls).toEqual(['reply']);
  });

  test('la marque de traduction reçoit le toucher dans une barre qui le laisse passer (#26316)', () => {
    const el = mount(bottomBar({ showsCaption: false, translation: <button type="button">Voir en français</button> }));
    expect(el.querySelector('[data-story-translation]')?.className).toContain('pointer-events-auto');
  });

  test('loi 4 — la story d’autrui seule offre la réponse : sans rappel, aucune capsule', () => {
    const el = mount(bottomBar());
    expect(el.querySelector('[data-viewer-reply]')).toBeNull();
  });

  test('réagir : le rail commun appelle la réaction existante et disparaît sous la feuille', () => {
    const calls: string[] = [];
    const el = mount(bottomBar({ rail: rail({ react: () => calls.push('react'), comments: () => calls.push('comments') }) }));
    click(el.querySelector('[data-viewer-bottom-bar] [data-story-action-rail] [data-story-action="react"]'));
    expect(calls).toEqual(['react']);
  });

  test('« Répondre » n’est plus un bouton du rail : la capsule le porte, le rail garde « Commentaires »', () => {
    const el = mount(bottomBar({ onReply: () => undefined, rail: rail({ react: () => undefined, comments: () => undefined }) }));
    expect(el.querySelector('[data-story-action="reply"]')).toBeNull();
    expect(el.querySelector('[data-story-action="comments"]')).not.toBeNull();
    expect(el.querySelector('[data-viewer-reply]')).not.toBeNull();
  });

  test('la légende partage la rangée du rail (jamais dessous) et chaque contenu garde SA langue', () => {
    const el = mount(bottomBar({ rail: rail({ react: () => undefined }) }));
    const row = el.querySelector('[data-viewer-bottom-row]');
    expect(row?.querySelector('[data-viewer-caption]')).not.toBeNull();
    expect(row?.querySelector('[data-story-action-rail]')).not.toBeNull();
    expect(el.querySelector('[data-viewer-caption] p[lang="fr"]')?.textContent).toBe('Le lac, ce matin.');
    expect(el.querySelector('[data-story-media-caption]')?.getAttribute('lang')).toBe('fr');
  });

  test('une story de TEXTE ne pose aucune légende sur la scène : le texte EST la scène', () => {
    const el = mount(bottomBar({ showsCaption: false }));
    expect(el.querySelector('[data-viewer-caption]')).toBeNull();
  });

  test('sans légende, aucun voile : le fond choisi par l’AUTEUR n’est pas assombri sous le rail et la capsule', () => {
    const el = mount(bottomBar({ showsCaption: false, onReply: () => undefined, rail: rail({ react: () => undefined }) }));
    const bar = el.querySelector('[data-viewer-bottom-bar]');
    expect(bar).not.toBeNull();
    expect(bar?.className).not.toContain('viewer-scrim-bottom');
  });

  test('avec une légende, le voile tient le blanc du texte au-dessus d’AA', () => {
    const el = mount(bottomBar({ rail: rail({ react: () => undefined }) }));
    expect(el.querySelector('[data-viewer-bottom-bar]')?.className).toContain('viewer-scrim-bottom');
  });

  test('#9074 — les deux légendes ouvrent leurs adresses : la carte par /l/, le reste en direct', () => {
    const trackingLinks = [{ url: 'https://exemple.org/lac', token: 'Lac42' }];
    const el = mount(
      bottomBar({
        content: { text: 'Le lac https://exemple.org/lac', language: 'fr' },
        mediaCaption: { text: 'Photo https://ailleurs.net/brume', language: 'fr' },
        trackingLinks,
      }),
    );
    const links = [...el.querySelectorAll('[data-viewer-caption] a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/l/Lac42', 'https://ailleurs.net/brume']);
    expect(links[0]?.textContent).toBe('m+Lac42');
    expect(links.every((a) => a.hasAttribute('data-claims-gesture'))).toBe(true);
    expect(el.querySelector('[data-story-media-caption] a')).not.toBeNull();
  });

  test('#9072 — tenue par l’appui long : la légende RESTE lisible et la capsule quitte le flux, pour que le texte redescende', () => {
    const el = mount(bottomBar({ held: true, onReply: () => undefined, rail: rail({ react: () => undefined }) }));
    const bar = el.querySelector('[data-viewer-bottom-bar]');
    expect(bar?.hasAttribute('inert')).toBe(false);
    expect(bar?.getAttribute('data-chrome-yields')).toBe('shown');
    expect(el.querySelector('[data-viewer-caption] p')?.textContent).toBe('Le lac, ce matin.');
    expect(el.querySelector('[data-viewer-reply]')).toBeNull();
  });

  test('#9072 — tenue par l’appui long : le rail cède (inerte, invisible) sans changer la largeur de la légende', () => {
    const el = mount(bottomBar({ held: true, rail: rail({ react: () => undefined }) }));
    const railSlot = el.querySelector('[data-viewer-bottom-row] [data-viewer-rail-slot]');
    expect(railSlot?.hasAttribute('inert')).toBe(true);
    expect(railSlot?.getAttribute('data-chrome-yields')).toBe('hidden');
    expect(railSlot?.querySelector('[data-story-action-rail]')).not.toBeNull();
  });

  test('cédante avec la feuille : la barre devient inerte, rail compris', () => {
    const el = mount(bottomBar({ hidden: true, onReply: () => undefined }));
    expect(el.querySelector('[data-viewer-bottom-bar]')?.hasAttribute('inert')).toBe(true);
  });
});

describe('la légende tronquée se déplie au tap, comme iOS', () => {
  const restores: (() => void)[] = [];
  afterEach(() => restores.splice(0).forEach((restore) => restore()));

  /* Le pas-de-deux du descripteur est écrit UNE fois (#21658) : il pose aussi le
     MUTATEUR par défaut, sans quoi `scrollHeight` reste un accesseur nu et toute
     affectation LÈVE dans les fichiers suivants du même processus `bun test`. */
  const overflowing = (scrollHeight: number, clientHeight: number): void => {
    const proto = window.HTMLElement.prototype;
    restores.push(
      patchPrototypes([
        [proto, 'scrollHeight', { get: () => scrollHeight }],
        [proto, 'clientHeight', { get: () => clientHeight }],
      ]),
    );
  };

  const bar = (props: { readonly expanded: boolean; readonly onChange: (expanded: boolean) => void }) => (
    <StoryBottomBar
      hidden={false}
      language="fr"
      showsCaption
      content={{ text: 'Une très longue légende. '.repeat(20), language: 'fr' }}
      mediaCaption={null}
      rail={null}
      captionExpanded={props.expanded}
      onCaptionExpandedChange={props.onChange}
    />
  );

  test('tronquée, un tap sur la légende la déplie avec un retour léger, sans toucher à la scène', () => {
    overflowing(240, 96);
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    restores.push(() => installHapticsDriver(null));
    const changes: boolean[] = [];
    const bubbled: string[] = [];
    const el = mount(
      <div onPointerDown={() => bubbled.push('down')} onPointerUp={() => bubbled.push('up')}>
        {bar({ expanded: false, onChange: (next) => changes.push(next) })}
      </div>,
    );
    const fold = el.querySelector<HTMLElement>('[data-story-caption-fold]');
    expect(fold?.hasAttribute('role')).toBe(false);
    expect(fold?.hasAttribute('tabindex')).toBe(false);
    act(() => {
      fold?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      fold?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
    click(fold);
    expect(changes).toEqual([true]);
    expect(bubbled).toEqual([]);
    expect(cues).toEqual(['light']);
  });

  test('tronquée, le clavier et le lecteur d’écran l’atteignent par un bouton frère, nommé et dit replié', () => {
    overflowing(240, 96);
    const changes: boolean[] = [];
    const el = mount(bar({ expanded: false, onChange: (next) => changes.push(next) }));
    const toggle = el.querySelector<HTMLButtonElement>('button[data-story-caption-toggle]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(toggle?.textContent).toBe('Plus');
    expect(toggle?.closest('[data-story-caption-fold]')).toBeNull();
    click(toggle);
    expect(changes).toEqual([true]);
  });

  test('une légende tronquée qui porte un lien ne met aucun lien dans un bouton, et le lien ne la déplie pas', () => {
    overflowing(240, 96);
    const changes: boolean[] = [];
    const el = mount(
      <StoryBottomBar
        hidden={false}
        language="fr"
        showsCaption
        content={{ text: `${'Une très longue légende. '.repeat(20)} https://meeshy.me`, language: 'fr' }}
        mediaCaption={null}
        rail={null}
        captionExpanded={false}
        onCaptionExpandedChange={(next) => changes.push(next)}
      />,
    );
    const links = [...el.querySelectorAll('[data-story-caption-fold] a')];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link.closest('[role="button"], button')).toBeNull();
    click(links[0] as HTMLElement);
    expect(changes).toEqual([]);
  });

  test('dépliée, elle n’est plus rognée et un second tap la replie', () => {
    overflowing(240, 96);
    const changes: boolean[] = [];
    const el = mount(bar({ expanded: true, onChange: (next) => changes.push(next) }));
    const fold = el.querySelector<HTMLElement>('[data-story-caption-fold]');
    expect(el.querySelector('button[data-story-caption-toggle]')?.getAttribute('aria-expanded')).toBe('true');
    expect(el.querySelector<HTMLElement>('[data-story-caption-fold] [lang]')?.style.getPropertyValue('-webkit-line-clamp')).toBe('');
    click(fold);
    expect(changes).toEqual([false]);
  });

  test('dépliée, une légende plus haute que l’écran défile dans une zone bornée au lieu de passer sous l’en-tête', () => {
    overflowing(2400, 96);
    const el = mount(bar({ expanded: true, onChange: () => undefined }));
    const fold = el.querySelector<HTMLElement>('[data-story-caption-fold]');
    expect(fold?.style.maxHeight).not.toBe('');
    expect(fold?.style.overflowY).toBe('auto');
    const folded = mount(bar({ expanded: false, onChange: () => undefined }));
    expect(folded.querySelector<HTMLElement>('[data-story-caption-fold]')?.style.overflowY).not.toBe('auto');
  });

  test('une légende qui tient n’est pas un bouton', () => {
    overflowing(80, 80);
    const el = mount(bar({ expanded: false, onChange: () => undefined }));
    expect(el.querySelector('[data-story-caption-fold]')?.hasAttribute('role')).toBe(false);
    expect(el.querySelector('[data-story-caption-toggle]')).toBeNull();
  });
});
