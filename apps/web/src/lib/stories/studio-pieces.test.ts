import { describe, expect, test } from 'bun:test';

import { CanvasV3Schema, type CanvasV3 } from '@meeshy/shared/types/canvas-v3';
import { SCENE_LINK_STYLES, SCENE_MENTION_VARIANTS } from '@meeshy/shared/utils/scene-sticker-style';
import { sceneLinkPosedScale } from '@meeshy/shared/utils/scene-link-pose';
import { STORY_LIMITS } from '@meeshy/shared/utils/story-limits';

import type { FeedPost } from '@/lib/api/feed-pages';

import { composeStoryCanvasPages } from './story-document';
import {
  currentStudioPage,
  emptyStudioDraft,
  isStudioDraftEmpty,
  spokenTextOfStudio,
  studioDraftFromSnapshot,
  studioSnapshotOf,
  studioTextRefusal,
  withAddedText,
  withText,
  withTextLayer,
  withoutText,
  type StudioDraft,
} from './studio';
import { studioEditHydration } from './studio-edit';
import { studioEditSavePlan } from './studio-edit-plan';
import { withPageTitle, withResolvedLink } from './studio-link-facts';
import { withPosedMention } from './studio-mention-pose';
import { pieceFormOf, pieceRestyles, studioLinkOf, studioLinkOfTarget, trackedTokenOf, withLinkReplaced, withPosedLink, withRestyledPiece, withTypedLink } from './studio-pieces';
import { settlePages, studioPublishPlan } from './studio-publish';

/**
 * **LES LIENS ET LES MENTIONS POSÉS SUR LA SCÈNE** (#26804, #26805, #26806) —
 * la loi du studio : ce que chaque geste écrit dans le brouillon, et ce qui en
 * part à la publication. Les gestes, eux, se prouvent à l'écran
 * (`story-compose-pieces.test.tsx`).
 */
const POST_ID = '65f0a1b2c3d4e5f6a7b8c9d0';
const LEA = { id: 'u-lea', username: 'lea' } as const;

const written = (text: string): StudioDraft => withText(emptyStudioDraft('fr'), 'text-1', text);
const link = (url = 'https://exemple.fr/page') => studioLinkOf(url)!;
const posed = (url?: string) => withPosedLink(emptyStudioDraft('fr'), link(url), 'fr');
const mentioned = (draft: StudioDraft = emptyStudioDraft('fr')) => withPosedMention(draft, LEA, 'brand', 'fr');

const documentOf = (draft: StudioDraft): CanvasV3 | null => composeStoryCanvasPages(draft.pages.map((page) => ({ id: page.id, texts: page.texts })), null);
const objectsOf = (draft: StudioDraft) => documentOf(draft)?.scenes?.[0]?.objects.filter((object) => object.kind !== 'media') ?? [];
const plan = async (draft: StudioDraft) => {
  const result = studioPublishPlan({ pages: draft.pages, settled: await settlePages(draft.pages, () => null), choice: { kind: 'POST', layout: null } });
  if (result.kind !== 'ready') throw new Error(result.kind);
  return result.publications[0]!;
};

describe('un lien posé', () => {
  test('part en sticker 🔗 dont les emplacements sont des chaînes, à la première forme, au centre', () => {
    const [sticker, ...rest] = objectsOf(posed());
    expect(rest).toEqual([]);
    expect(sticker).toMatchObject({
      kind: 'sticker',
      plane: 'fg',
      anchor: { t: 'free', x: 0.5, y: 0.5 },
      transform: { scale: sceneLinkPosedScale({ linkHost: 'exemple.fr' }), rotation: 0 },
      payload: { emoji: '🔗', templateId: 'link.card', slots: { linkUrl: 'https://exemple.fr/page', linkHost: 'exemple.fr' } },
    });
    expect(CanvasV3Schema.safeParse(documentOf(posed())).success).toBe(true);
  });

  test('prend la place de l’invite à écrire : la page ne garde pas de texte vide sous lui', () => {
    const page = currentStudioPage(posed());
    expect(page.texts).toHaveLength(1);
    expect(page.selected).toBe(page.texts[0]!.id);
    expect(isStudioDraftEmpty(posed())).toBe(false);
  });

  test('n’est ni un texte dit, ni un texte compté : aucune langue ne se déclare pour lui', async () => {
    expect(spokenTextOfStudio(posed())).toBe('');
    expect((await plan(posed())).hasText).toBe(false);
    expect((await plan(withText(withAddedText(posed(), 'fr'), 'text-3', 'Bonjour'))).hasText).toBe(true);
  });

  test('le plafond des stickers est le sien, celui des textes ne le compte pas', () => {
    const full = Array.from({ length: STORY_LIMITS.maxStickersPerScene }).reduce<StudioDraft>((draft) => withPosedLink(draft, link(), 'fr'), emptyStudioDraft('fr'));
    expect(currentStudioPage(full).texts).toHaveLength(STORY_LIMITS.maxStickersPerScene);
    expect(withPosedLink(full, link(), 'fr')).toBe(full);
    expect(studioTextRefusal(full)).toBeNull();
  });

  test('une adresse qui n’est pas du web ne se pose pas', () => {
    ['javascript:alert(1)', 'file:///etc/passwd', 'https://banque.fr@pirate.io', 'mailto:a@b.fr', ''].forEach((url) => expect(studioLinkOf(url)).toBeNull());
  });

  test('changer de forme suit l’ordre partagé, sans bouger ni l’adresse, ni la place, ni l’échelle', () => {
    const id = currentStudioPage(posed()).selected!;
    const placed = withTextLayer(posed(), id, (layer) => ({ ...layer, pose: { x: 0.3, y: 0.7, scale: 1.4, rotation: 12 } }));
    const forms = SCENE_LINK_STYLES.reduce<readonly StudioDraft[]>((drafts) => [...drafts, withRestyledPiece(drafts[drafts.length - 1]!, id)], [placed]);
    expect(forms.map((draft) => currentStudioPage(draft).texts[0]!.link?.templateId)).toEqual([...SCENE_LINK_STYLES, SCENE_LINK_STYLES[0]]);
    const last = currentStudioPage(forms[forms.length - 1]!).texts[0]!;
    expect(last.pose).toEqual(currentStudioPage(placed).texts[0]!.pose);
    expect(last.link!.slots).toEqual(currentStudioPage(placed).texts[0]!.link!.slots);
  });

  test('« Modifier » remplace l’adresse sur place, et garde l’identité de l’objet', () => {
    const id = currentStudioPage(posed()).selected!;
    const next = withLinkReplaced(posed(), id, studioLinkOf('https://autre.fr', 'link.note')!);
    expect(currentStudioPage(next).texts.map((layer) => [layer.id, layer.link?.templateId, layer.link?.slots.linkUrl])).toEqual([[id, 'link.note', 'https://autre.fr']]);
  });

  test('retiré quand il est seul, il rend une page vierge — jamais son adresse en texte', () => {
    const cleared = withoutText(posed(), currentStudioPage(posed()).selected!);
    expect(isStudioDraftEmpty(cleared)).toBe(true);
    expect(currentStudioPage(cleared).texts[0]!.link).toBeUndefined();
  });

  test('le brouillon relu le rend tel quel ; une forme inconnue ou une adresse dangereuse n’y revient pas', () => {
    const snapshot = studioSnapshotOf(posed(), 'fr');
    const relu = studioDraftFromSnapshot(JSON.parse(JSON.stringify(snapshot)), (url) => url, 'fr');
    expect(objectsOf(relu)).toEqual(objectsOf(posed()));
    const tampered = (change: object) => ({ ...snapshot, pages: snapshot.pages.map((page) => ({ ...page, texts: page.texts.map((layer) => ({ ...layer, ...change })) })) });
    [{ link: { templateId: 'link.card', slots: { linkUrl: 'javascript:alert(1)' } } }, { link: { templateId: 'link.inconnue', slots: { linkUrl: 'https://a.fr' } } }].forEach((change) =>
      expect(objectsOf(studioDraftFromSnapshot(tampered(change), (url) => url, 'fr')).filter((object) => object.kind === 'sticker')).toEqual([]),
    );
  });
});

describe('une publication Meeshy posée (#26806)', () => {
  test('seule l’adresse voyage : trois emplacements, rien de la publication', () => {
    expect(studioLinkOf(`https://meeshy.me/reel/${POST_ID}?utm=x`)).toEqual({
      templateId: 'link.card',
      slots: { linkUrl: `https://meeshy.me/reel/${POST_ID}`, linkHost: 'meeshy.me', linkContent: 'REEL' },
    });
    expect(Object.keys((objectsOf(posed(`https://meeshy.me/post/${POST_ID}`))[0]!.payload as { slots: object }).slots).sort()).toEqual(['linkContent', 'linkHost', 'linkUrl']);
  });

  test('un lien suivi se pose en lien, puis devient la carte une fois sa cible connue', () => {
    const tracked = studioLinkOf('https://staging.meeshy.me/l/abc123')!;
    expect(tracked.slots.linkContent).toBeUndefined();
    expect(studioLinkOfTarget(tracked, { postId: POST_ID, type: 'STORY' }).slots).toEqual({
      linkUrl: `https://staging.meeshy.me/story/${POST_ID}`,
      linkHost: 'staging.meeshy.me',
      linkContent: 'STORY',
    });
    expect(trackedTokenOf(tracked)).toBe('abc123');
    expect(trackedTokenOf(link())).toBeNull();
  });

  test('la cible connue plus tard rejoint le lien où qu’il soit, dans la forme que l’auteur a choisie depuis', () => {
    const address = 'https://meeshy.me/l/abc123';
    const draft = withRestyledPiece(posed(address), currentStudioPage(posed(address)).selected!);
    const id = currentStudioPage(draft).selected!;
    const resolved = currentStudioPage(withResolvedLink(draft, id, address, { postId: POST_ID, type: null })).texts[0]!;
    expect(resolved.link).toEqual({ templateId: 'link.pill', slots: { linkUrl: `https://meeshy.me/post/${POST_ID}`, linkHost: 'meeshy.me', linkContent: 'POST' } });
    expect(resolved.text).toBe(resolved.link!.slots.linkUrl!);
    const replaced = withLinkReplaced(draft, id, link());
    expect(withResolvedLink(replaced, id, address, { postId: POST_ID, type: null })).toBe(replaced);
  });
});

describe('le titre de la page arrive après la pose (#26804)', () => {
  const address = 'https://exemple.fr/page';

  test('il se range dans l’emplacement que tous les lecteurs lisent, sans toucher à la forme choisie', () => {
    const draft = withRestyledPiece(posed(address), currentStudioPage(posed(address)).selected!);
    const id = currentStudioPage(draft).selected!;
    expect(currentStudioPage(withPageTitle(draft, id, address, '  Dix recettes d’hiver ')).texts[0]!.link).toEqual({
      templateId: 'link.pill',
      slots: { linkUrl: address, linkHost: 'exemple.fr', linkTitle: 'Dix recettes d’hiver' },
    });
  });

  test('un titre long réduit la carte pour qu’elle reste dans la scène ; il voyage entier, et le grossissement de l’auteur reste', () => {
    const title = 'Dix recettes d’hiver à préparer un dimanche soir';
    const draft = posed(address);
    const id = currentStudioPage(draft).selected!;
    const [before] = currentStudioPage(draft).texts;
    const [after] = currentStudioPage(withPageTitle(draft, id, address, title)).texts;
    expect(after!.link!.slots.linkTitle).toBe(title);
    expect(after!.pose.scale).toBeCloseTo(sceneLinkPosedScale(after!.link!.slots), 6);
    expect(after!.pose.scale).toBeLessThan(before!.pose.scale);
    const grown = withTextLayer(draft, id, (layer) => ({ ...layer, pose: { ...layer.pose, scale: layer.pose.scale * 1.5 } }));
    expect(currentStudioPage(withPageTitle(grown, id, address, title)).texts[0]!.pose.scale).toBeCloseTo(after!.pose.scale * 1.5, 6);
  });

  test('un titre vide, ou un lien remplacé entre-temps, ne change rien', () => {
    const draft = posed(address);
    const id = currentStudioPage(draft).selected!;
    expect(withPageTitle(draft, id, address, '   ')).toBe(draft);
    const replaced = withLinkReplaced(draft, id, link('https://autre.fr'));
    expect(withPageTitle(replaced, id, address, 'Dix recettes d’hiver')).toBe(replaced);
  });
});

describe('un texte tapé qui est une adresse devient un lien (#26804)', () => {
  test('même objet, même place, même échelle, même rotation, même rang', () => {
    const pose = { x: 0.25, y: 0.8, scale: 1.3, rotation: -8 };
    const draft = withText(withAddedText(withTextLayer(written('exemple.fr/page'), 'text-1', (layer) => ({ ...layer, pose })), 'fr'), 'text-2', 'Au-dessus');
    const converted = withTypedLink(draft, 'text-1');
    const [first, second] = objectsOf(converted);
    expect(first).toMatchObject({ id: 'text-1', kind: 'sticker', anchor: { x: 0.25, y: 0.8 }, transform: { scale: 1.3 * sceneLinkPosedScale({ linkHost: 'exemple.fr' }), rotation: -8 }, payload: { slots: { linkUrl: 'https://exemple.fr/page' } } });
    expect(second).toMatchObject({ id: 'text-2', kind: 'text' });
    expect(first!.z).toBe(objectsOf(draft)[0]!.z);
  });

  test('une phrase qui contient un lien, une mention et un texte sans adresse restent ce qu’ils sont', () => {
    ['Regarde https://exemple.fr', 'photo.jpg', 'Bonjour', ''].forEach((text) => {
      const draft = written(text);
      expect(withTypedLink(draft, 'text-1')).toBe(draft);
    });
    const mention = mentioned();
    expect(withTypedLink(mention, currentStudioPage(mention).selected!)).toBe(mention);
  });
});

describe('une mention posée (#26805)', () => {
  test('est un texte « @pseudo » qui porte la personne, dans l’apparence d’avant', () => {
    expect(objectsOf(mentioned())).toMatchObject([
      { kind: 'text', anchor: { x: 0.5, y: 0.62 }, payload: { text: '@lea', referenceUserId: 'u-lea', fontSize: 64, textStyle: 'bold', textColor: 'FFFFFF', frameShape: 'rounded', backgroundStyle: { type: 'solid', hex: '6366F1' } } },
    ]);
    expect(CanvasV3Schema.safeParse(documentOf(mentioned())).success).toBe(true);
  });

  test('change de variante sans perdre la personne ni la place, et revient à la première', () => {
    const id = currentStudioPage(mentioned()).selected!;
    const looks = SCENE_MENTION_VARIANTS.reduce<readonly StudioDraft[]>((drafts) => [...drafts, withRestyledPiece(drafts[drafts.length - 1]!, id)], [mentioned()]);
    const payloads = looks.map((draft) => objectsOf(draft)[0]!.payload);
    expect(payloads.map((payload) => payload.textColor)).toEqual(['FFFFFF', '4338CA', 'FFFFFF', 'FFFFFF', 'FFFFFF', '1F2937', 'FFFFFF']);
    expect(payloads[3]).toMatchObject({ frameShape: 'pill', frameBorderWidth: 4, frameBorderColor: 'FFFFFF', referenceUserId: 'u-lea' });
    expect('backgroundStyle' in payloads[3]!).toBe(false);
    expect(payloads[6]).toEqual(payloads[0]!);
    expect(looks.map((draft) => pieceFormOf(currentStudioPage(draft).texts[0]!))).toEqual([...SCENE_MENTION_VARIANTS, SCENE_MENTION_VARIANTS[0]!].map(({ id: variant }) => `mention.${variant}`));
    expect(pieceFormOf(currentStudioPage(posed()).texts[0]!)).toBe('link.card');
    expect(pieceFormOf(currentStudioPage(written('Bonjour')).texts[0]!)).toBeNull();
    expect(pieceRestyles(currentStudioPage(mentioned()).texts[0]!)).toBe(true);
    expect(pieceRestyles(currentStudioPage(written('Bonjour')).texts[0]!)).toBe(false);
  });

  test('une personne, un seul badge par scène : la choisir encore change son badge', () => {
    const twice = withPosedMention(mentioned(), LEA, 'note', 'fr');
    expect(objectsOf(twice)).toHaveLength(1);
    expect(objectsOf(twice)[0]!.payload.textColor).toBe('1F2937');
    const two = withPosedMention(mentioned(), { id: 'u-max', username: 'max' }, 'brand', 'fr');
    expect(objectsOf(two).map((object) => (object.anchor as { y: number }).y.toFixed(2))).toEqual(['0.62', '0.68']);
  });

  test('retouchée, elle mentionne encore la personne ; le pseudo d’un AUTRE ne la nomme plus', async () => {
    const id = currentStudioPage(mentioned()).selected!;
    const renamed = withText(mentioned(), id, 'Ma sœur');
    expect(objectsOf(renamed)[0]!.payload).toMatchObject({ text: 'Ma sœur', referenceUserId: 'u-lea' });
    expect((await plan(renamed)).mentions).toEqual([{ userId: 'u-lea', display: 'PINNED' }]);
    const other = withText(renamed, id, '@leo');
    expect('referenceUserId' in objectsOf(other)[0]!.payload).toBe(false);
    expect(objectsOf(withText(other, id, '@lea'))[0]!.payload.referenceUserId).toBe('u-lea');
  });

  test('ne compte pas dans le texte dit : un pseudo n’a pas de langue', () => {
    expect(spokenTextOfStudio(mentioned())).toBe('');
  });

  test('part déclarée PINNED, une fois par personne ; sans mention la clé ne part pas', async () => {
    expect((await plan(mentioned())).mentions).toEqual([{ userId: 'u-lea', display: 'PINNED' }]);
    expect('mentions' in (await plan(written('@lea')))).toBe(false);
  });

  test('le brouillon relu garde la personne et la variante', () => {
    const outline = withPosedMention(emptyStudioDraft('fr'), LEA, 'outline', 'fr');
    const relu = studioDraftFromSnapshot(JSON.parse(JSON.stringify(studioSnapshotOf(outline, 'fr'))), (url) => url, 'fr');
    expect(objectsOf(relu)).toEqual(objectsOf(outline));
  });
});

describe('rouvrir une publication (#25082)', () => {
  const served = (draft: StudioDraft, overrides: Partial<FeedPost> = {}): FeedPost => ({
    id: 'p-1',
    type: 'POST',
    createdAt: '2026-12-01T10:00:00.000Z',
    content: '',
    originalLanguage: 'fr',
    visibility: 'PUBLIC',
    author: { id: 'u-moi' },
    media: [],
    storyEffects: documentOf(draft),
    ...overrides,
  });
  const reopened = (post: FeedPost) => {
    const hydration = studioEditHydration({ post, viewerId: 'u-moi', resolveUrl: (url) => url, language: 'fr' });
    if (hydration.kind !== 'studio') throw new Error(hydration.reason);
    return hydration;
  };
  const saved = async (draft: StudioDraft, origin: ReturnType<typeof reopened>['origin']) => {
    const result = studioEditSavePlan({ origin, draft, settled: await settlePages(draft.pages, () => null), language: 'fr' });
    if (result.kind !== 'ready') throw new Error(result.kind);
    return result.update.body;
  };

  test('un lien et une mention reviennent tels qu’ils sont partis', () => {
    const draft = withPosedMention(posed(`https://meeshy.me/post/${POST_ID}`), LEA, 'note', 'fr');
    expect(objectsOf(reopened(served(draft)).draft)).toEqual(objectsOf(draft));
  });

  test('une mention retouchée ailleurs revient avec sa personne, et la garde', () => {
    const renamed = withText(mentioned(), currentStudioPage(mentioned()).selected!, 'Ma sœur');
    const { draft } = reopened(served(renamed));
    expect(objectsOf(draft)).toEqual(objectsOf(renamed));
    const relu = studioDraftFromSnapshot(JSON.parse(JSON.stringify(studioSnapshotOf(draft, 'fr'))), (url) => url, 'fr');
    expect(objectsOf(relu!)[0]!.payload.referenceUserId).toBe('u-lea');
  });

  test('un autre sticker, ou un lien dangereux, refuse la réouverture plutôt que de se perdre', () => {
    const sticker = (payload: object): FeedPost =>
      served(posed(), { storyEffects: { v: 3, scenes: [{ id: 's', objects: [{ id: 'k', kind: 'sticker', anchor: { t: 'free', x: 0.5, y: 0.5 }, plane: 'fg', z: 1, transform: { scale: 1, rotation: 0, opacity: 1 }, payload }] }] } });
    [{ emoji: '🔥' }, { emoji: '🔗', templateId: 'link.card', slots: { linkUrl: 'javascript:alert(1)' } }, { emoji: '📍', templateId: 'location.card', slots: { placeName: 'Port' } }, { emoji: '🔗', templateId: 'link.card', slots: { linkUrl: 'https://exemple.fr' }, animation: 'pulse' }].forEach((payload) =>
      expect(studioEditHydration({ post: sticker(payload), viewerId: 'u-moi', resolveUrl: (url) => url, language: 'fr' })).toEqual({ kind: 'unsupported', reason: 'object' }),
    );
  });

  test('enregistrer ne touche les personnes déclarées que si un badge a changé, et garde celles que la scène ne porte pas', async () => {
    const mentions = [
      { userId: 'u-lea', username: 'lea', display: 'PINNED' as const },
      { userId: 'u-note', username: 'note', display: 'NOTE' as const },
      { userId: 'u-texte', username: 'texte', display: 'INLINE' as const },
    ];
    const { draft, origin } = reopened(served(mentioned(), { mentions }));
    expect('mentions' in (await saved(draft, origin))).toBe(false);
    const added = withPosedMention(draft, { id: 'u-max', username: 'max' }, 'brand', 'fr');
    expect((await saved(added, origin)).mentions).toEqual([
      { userId: 'u-lea', display: 'PINNED' },
      { userId: 'u-note', display: 'NOTE' },
      { userId: 'u-max', display: 'PINNED' },
    ]);
    const removed = withoutText(added, currentStudioPage(draft).texts[0]!.id);
    expect((await saved(removed, origin)).mentions).toEqual([
      { userId: 'u-note', display: 'NOTE' },
      { userId: 'u-max', display: 'PINNED' },
    ]);
  });

  test('des personnes déclarées INCONNUES (un cache d’avant) ne s’effacent pas : rien ne part', async () => {
    const { draft, origin } = reopened(served(mentioned()));
    expect('mentions' in (await saved(withPosedMention(draft, { id: 'u-max', username: 'max' }, 'brand', 'fr'), origin))).toBe(false);
  });
});
