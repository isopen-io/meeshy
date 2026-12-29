import { describe, expect, test } from 'bun:test';

import { STUDIO_PAGE_MAX } from '@/lib/stories/studio';
import { offerStudioSeedOf } from '@/lib/stories/studio-seed';
import { addDoor, addPanelInput, flush, harness, mount, pickFiles, registerStudioBench } from '@/test-support/story-studio-bench';

/**
 * `StoryComposeScreen` — IMPORTER PLUSIEURS MÉDIAS D'UN GESTE (#8533), par la
 * porte « Ajouter » (#23033) : la tuile Photos de son panneau est `multiple`,
 * N fichiers choisis sur une scène vide font N scènes, et ce qu'on ajoute à une
 * scène qui a déjà un fond se pose par-dessus, jamais à sa place.
 */

registerStudioBench();

const pageTiles = (host: ParentNode) => host.querySelectorAll<HTMLButtonElement>('[data-story-studio-page-tile]');
const media = (name: string, type = 'image/jpeg') => new File([new Uint8Array([1, 2, 3])], name, { type });

function selectFiles(host: ParentNode, files: readonly File[], source: 'photo' | 'file' = 'photo'): void {
  pickFiles(addPanelInput(host, source), files);
}

describe('StoryComposeScreen — importer plusieurs médias d’un geste (#8533)', () => {
  test('la tuile Photos du panneau « Ajouter » accepte PLUSIEURS fichiers dès l’ouverture, au post comme à la story ; plus aucune porte de fichier pour le fond ou le calque', () => {
    for (const kind of ['POST', 'STORY'] as const) {
      const el = mount(harness({}).deps, kind);
      expect(addPanelInput(el, 'photo').multiple).toBe(true);
      expect(el.querySelector('input[data-door="visual"], input[data-door="overlay"]')).toBeNull();
    }
  });

  test('trois médias ⇒ trois scènes, la première courante, chacune montée une fois', async () => {
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    selectFiles(el, [media('a.jpg'), media('b.mp4', 'video/mp4'), media('c.png', 'image/png')]);
    await flush(() => pageTiles(el).length === 3 && bench.uploadCreations() === 3);
    expect(pageTiles(el)[0]?.getAttribute('aria-current')).toBe('true');
    expect(el.querySelector('[data-scene-stage]')?.getAttribute('data-story-studio-current-page')).toBe('page-1');
    expect(bench.uploadCreations()).toBe(3);
  });

  test('au-delà du plafond, le pied dit combien de médias n’ont pas été importés', async () => {
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    selectFiles(el, Array.from({ length: STUDIO_PAGE_MAX + 2 }, (_, i) => media(`m${i}.jpg`)));
    await flush(() => pageTiles(el).length === STUDIO_PAGE_MAX);
    const refusal = el.querySelector('[data-place-refusal]');
    expect(refusal?.getAttribute('data-place-refusal')).toBe('import-max');
    expect(refusal?.textContent).toContain('2');
  });
});

describe('StoryComposeScreen — ce qu’on ajoute se pose, rien ne s’écrase (#23033)', () => {
  test('choisir referme le panneau ; la porte n’est plus enfoncée', async () => {
    const el = mount(harness({}).deps, 'POST');
    selectFiles(el, [media('a.jpg')]);
    await flush();
    expect(el.querySelector('[data-story-studio-add]')).toBeNull();
    expect(addDoor(el)?.getAttribute('aria-pressed')).toBe('false');
  });

  test('un média ajouté à une scène qui a déjà un fond se pose PAR-DESSUS, en calque, sans ouvrir de scène', async () => {
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    selectFiles(el, [media('a.jpg')]);
    await flush(() => bench.uploadCreations() === 1);
    selectFiles(el, [media('b.jpg')]);
    await flush(() => bench.uploadCreations() === 2);
    expect(pageTiles(el)).toHaveLength(0);
    expect(el.querySelector('[data-story-object-edit="overlay"]')).not.toBeNull();
  });

  test('une scène qui porte un fond ET un calque n’en perd aucun : le média suivant ouvre sa scène', async () => {
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    selectFiles(el, [media('a.jpg')]);
    selectFiles(el, [media('b.jpg')]);
    await flush(() => bench.uploadCreations() === 2);
    selectFiles(el, [media('c.jpg')]);
    await flush(() => pageTiles(el).length === 2 && bench.uploadCreations() === 3);
    expect(pageTiles(el)[1]?.getAttribute('aria-current')).toBe('true');
  });

  test('un son choisi par la tuile Fichier devient le son de la scène', async () => {
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    selectFiles(el, [media('voix.mp3', 'audio/mpeg')], 'file');
    await flush(() => el.querySelector('[data-story-studio-sound]') !== null);
    expect(bench.uploadCreations()).toBe(1);
    expect(pageTiles(el)).toHaveLength(0);
  });

  test('un fichier qu’aucune porte ne prend est refusé, et le pied le dit', async () => {
    const el = mount(harness({}).deps, 'POST');
    selectFiles(el, [media('notes.pdf', 'application/pdf')], 'file');
    await flush(() => el.querySelector('[data-place-refusal]') !== null);
    expect(el.querySelector('[data-place-refusal]')?.getAttribute('data-place-refusal')).toBe('door');
  });

  test('le panneau ne sert que ce qui a un effet sur une scène : Photos, Caméra, Fichier, un lien, une mention, une publication', async () => {
    const el = mount(harness({}).deps, 'POST');
    addPanelInput(el, 'photo');
    const sources = () => [...el.querySelectorAll('[data-story-studio-add] [data-composer-source]')].map((node) => node.getAttribute('data-composer-source'));
    await flush(() => sources().length > 3);
    expect(sources()).toEqual(['photo', 'camera', 'file', 'scene-link', 'scene-mention', 'scene-publication']);
  });

  test('Échap referme le panneau sans rien poser', async () => {
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    addPanelInput(el, 'photo');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flush(() => el.querySelector('[data-story-studio-add]') === null);
    expect(bench.uploadCreations()).toBe(0);
  });
});

describe('StoryComposeScreen — la montée ne recharge jamais le média de la scène (#8534)', () => {
  test('le média peint reste le MÊME élément, sur son URL locale, avant et après l’accusé de montée', async () => {
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    selectFiles(el, [media('a.jpg')]);
    await flush(() => el.querySelector('[data-scene-player] img') !== null);
    const painted = el.querySelector<HTMLImageElement>('[data-scene-player] img')!;
    const local = painted.getAttribute('src');
    expect(local?.startsWith('blob:')).toBe(true);
    await flush(() => el.querySelector('[data-asset-phase="ready"]') !== null || bench.uploadCreations() === 1);
    await flush();
    expect(el.querySelector('[data-scene-player] img')).toBe(painted);
    expect(painted.getAttribute('src')).toBe(local);
  });
});

describe('StoryComposeScreen — « Modifier avant de publier » un partage entrant (#9286)', () => {
  test('les fichiers partagés font une scène chacun, et leur texte devient le corps du post', async () => {
    offerStudioSeedOf({ files: [media('a.jpg'), media('b.mp4', 'video/mp4')], text: 'Vu ce matin' });
    const bench = harness({});
    const el = mount(bench.deps, 'POST');
    await flush(() => pageTiles(el).length === 2 && bench.uploadCreations() === 2);
    expect(el.querySelector('[data-story-post-text]')?.getAttribute('data-story-post-text')).toBe('written');
  });

  test('un partage sans fichier sème le seul corps : le studio s’ouvre sans fond', async () => {
    offerStudioSeedOf({ files: [], text: 'https://meeshy.me/a' });
    const el = mount(harness({}).deps, 'POST');
    await flush(() => el.querySelector('[data-story-post-text="written"]') !== null);
    expect(el.querySelector('[data-scene-player] img')).toBeNull();
  });
});
