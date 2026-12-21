import { createElement, lazy, Suspense, useState, type ReactNode, type RefObject } from 'react';

import { Glyph } from '@/components/glyph';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { PublicationKind } from '@/lib/stories/publication-kind';
import { withPage, withVisualFilter, type StudioDraft } from '@/lib/stories/studio';
import type { StudioBackgroundSection, StudioBackgroundToolAction } from '@/lib/stories/studio-background-tools';
import type { FilterThumbnailRenderer } from '@/lib/stories/studio-filter-thumbnails';
import type { StudioOpenTool } from '@/lib/stories/studio-focus';
import { STUDIO_INLINE_SECTION_KEYS, type StudioInlineSection } from '@/lib/stories/studio-inline-edit';
import { pageWithBackgroundTurned, type StudioPage } from '@/lib/stories/studio-page';
import {
  STUDIO_EFFECT_LABEL_KEYS,
  studioEffectCarousel,
  studioEffectToggled,
  studioRehearsal,
  studioSceneEffectsServed,
  studioTrailingFocus,
  studioTrailingFoot,
  studioTrailingOptions,
  studioTransitionsAfter,
  type StudioBackgroundColumn,
  type StudioEffectChoice,
  type StudioObjectColumn,
  type StudioSceneEffect,
  type StudioTrailingFoot,
} from '@/lib/stories/studio-scene-columns';
import { pageTransitionsOf, withPageTransitions } from '@/lib/stories/studio-scene-edit';
import { studioBackgroundMenuActions, type StudioBackgroundMenuAction } from '@/lib/stories/studio-scene-menu';
import { useLayerPresence } from '@/lib/view/dialog-exit';
import { FrameMark, RedoMark, UndoMark } from '@/routes/story-compose-chrome';
import type { StudioObjectAction } from '@/routes/story-compose-object-menu';
import { TimeMark } from '@/routes/story-compose-parts';
import { StudioTrailingColumn, type StudioColumnTile } from '@/routes/story-compose-scene-rails';
import { CropMark, DescribeMark, EffectMark, InlineSectionMark, ObjectActionMark, SoundMark, TrimMark, VisualEffectMark } from '@/routes/story-compose-scene-marks';
import type { StudioSceneObjectAction } from '@/routes/use-studio-objects';
import { useStudioRehearsal } from '@/routes/use-studio-rehearsal';

const StudioObjectMenu = lazy(() => import('@/routes/story-compose-object-menu').then((m) => ({ default: m.StudioObjectMenu })));
const StudioEffectCarousel = lazy(() => import('@/routes/story-compose-effects').then((m) => ({ default: m.StudioEffectCarousel })));
const StudioTransitionRows = lazy(() => import('@/routes/story-compose-effects').then((m) => ({ default: m.StudioTransitionRows })));
const StudioVisualEffects = lazy(() => import('@/routes/story-compose-effects').then((m) => ({ default: m.StudioVisualEffects })));

const BACKGROUND_LABELS = {
  edit: 'story.studio.background.menu.edit',
  retake: 'story.studio.background.menu.retake',
  forward: 'story.studio.background.menu.forward',
  rotate: 'story.studio.background.menu.rotate',
  remove: 'story.studio.background.menu.remove',
} as const;

const SECTION_LABELS = {
  frame: 'story.studio.tile.frame',
  filter: 'story.studio.editor.filter',
  describe: 'story.studio.background.tools.describe',
  trim: 'story.studio.background.tools.trim',
  sound: 'story.studio.background.tools.sound',
  crop: 'story.studio.background.tools.crop',
} as const satisfies Record<StudioBackgroundSection, InterfaceCatalogKey>;

const SECTION_GLYPHS: Record<StudioBackgroundSection, () => ReactNode> = {
  frame: () => <FrameMark size={20} />,
  filter: () => <VisualEffectMark size={20} />,
  describe: () => <DescribeMark size={20} />,
  trim: () => <TrimMark size={20} />,
  sound: () => <SoundMark size={20} />,
  crop: () => <CropMark size={20} />,
};

const FOOT_LABELS = { time: 'story.studio.tile.time', undo: 'story.studio.undo', redo: 'story.studio.redo' } as const;

type Point = { readonly x: number; readonly y: number };

/**
 * **LES COLONNES DE LA SCÈNE, CÔTÉ ÉCRAN** (#8715, #8794 — jumelle de
 * `MeeshyComposerHost+SceneColumns` iOS) : l'objet TOUCHÉ (dont les options
 * montent à droite, terminées par `(x)`), l'effet dont le carrousel est
 * ouvert (à la place de l'audience et de Publier), la répétition des
 * transitions, et le menu d'appui long du FOND. Sorti de `story-compose.tsx`
 * (budget de taille) : l'écran lui remet ses faits et ses gestes, ce hook
 * compose les deux colonnes selon `studio-scene-columns.ts`.
 */
export function useStudioSceneColumns({
  lang,
  page,
  kind,
  locked,
  retouching,
  tool,
  timeline,
  history,
  objects,
  edit,
  stageRef,
  background,
  backgroundTools,
  editing,
  hidden,
  thumbnails,
}: {
  readonly lang: InterfaceLanguage;
  readonly page: StudioPage;
  readonly kind: PublicationKind;
  readonly locked: boolean;
  readonly retouching: boolean;
  readonly tool: StudioOpenTool;
  /** « Temps » — `onToggle` nul sur une scène statique. */
  readonly timeline: { readonly open: boolean; readonly onToggle: (() => void) | null };
  readonly history: { readonly onUndo: (() => void) | null; readonly onRedo: (() => void) | null };
  readonly objects: {
    readonly ids: readonly string[];
    readonly nameOf: (id: string) => string;
    readonly actionsOf: (id: string) => readonly StudioSceneObjectAction[];
    readonly onDeselect: () => void;
  };
  readonly edit: (change: (current: StudioDraft) => StudioDraft, key?: string | null) => void;
  readonly stageRef: RefObject<HTMLElement | null>;
  /** Les gestes du menu du FOND (#8716). */
  readonly background: { readonly onEdit: () => void; readonly onRetake: () => void; readonly onForward: () => void; readonly onRemove: () => void };
  /** LES OUTILS DU FOND en cours (#8849) — `null` hors de leur mode. */
  readonly backgroundTools: {
    readonly column: StudioBackgroundColumn | null;
    readonly onSection: (section: StudioBackgroundSection) => void;
    readonly onExit: () => void;
  };
  /** L'OBJET EN ÉDITION (#9140, jumelle de #9138) — ses sous-outils au rail,
   * `null` hors édition. */
  readonly editing: {
    readonly column: StudioObjectColumn | null;
    readonly onSection: (section: StudioInlineSection) => void;
    readonly onExit: () => void;
  };
  readonly hidden: boolean;
  /** Le rendu des miniatures d'effet visuel — injectable pour les témoins (#9828). */
  readonly thumbnails?: FilterThumbnailRenderer | undefined;
}): {
  readonly trailing: ReactNode;
  readonly carousel: ReactNode;
  readonly onSelectObject: (id: string | null) => void;
  readonly onBackgroundMenu: ((point: Point) => void) | undefined;
  readonly backgroundMenu: ReactNode;
} {
  const [touched, setTouched] = useState<string | null>(null);
  const [openEffect, setOpenEffect] = useState<StudioSceneEffect | null>(null);
  const [menuAt, setMenuAt] = useState<Point | null>(null);
  const menuLayer = useLayerPresence(menuAt);
  const rehearse = useStudioRehearsal(stageRef);

  const toolOpen = timeline.open;
  const editsObject = tool === 'object' && editing.column !== null;
  const editsBackground = tool === 'background' && backgroundTools.column !== null;
  const focusedId = touched !== null && objects.ids.includes(touched) && !toolOpen && !editsBackground && !editsObject ? touched : null;
  const served = studioSceneEffectsServed(retouching ? null : (page.background?.mediaType ?? null));
  const carouselEffect = studioEffectCarousel({ open: openEffect, served, objectSelected: focusedId !== null, toolOpen: toolOpen || editsBackground || editsObject });
  const actionsId = editsObject ? (editing.column?.id ?? null) : focusedId;
  const actions = actionsId === null ? [] : objects.actionsOf(actionsId);
  const focus = studioTrailingFocus({
    toolOpen,
    object: focusedId === null ? null : { id: focusedId, actions: actions.map((action) => action.id) },
    effects: served,
    openEffect: carouselEffect,
    background: editsBackground ? backgroundTools.column : null,
    editing: editsObject ? editing.column : null,
  });

  const choose = (choice: StudioEffectChoice) => {
    const current = pageTransitionsOf(page);
    if (choice.kind === 'visual') edit((draft) => withVisualFilter(draft, 'visual', choice.filter));
    else edit((draft) => withPageTransitions(draft, studioTransitionsAfter(choice, current)));
    const plan = studioRehearsal(choice, current);
    if (plan !== null) rehearse(plan);
  };

  const backgroundHandlers: Record<StudioBackgroundMenuAction | StudioBackgroundToolAction, () => void> = {
    edit: background.onEdit,
    retake: background.onRetake,
    forward: background.onForward,
    rotate: () => edit((draft) => withPage(draft, draft.currentPage, pageWithBackgroundTurned)),
    remove: background.onRemove,
  };

  const entries = studioTrailingOptions(focus);
  const options = entries.flatMap((entry): StudioColumnTile[] => {
    if (entry.kind === 'effect') {
      return [
        {
          key: `effect.${entry.effect}`,
          label: translate(lang, STUDIO_EFFECT_LABEL_KEYS[entry.effect]),
          probe: `effect:${entry.effect}`,
          glyph: <EffectMark effect={entry.effect} />,
          pressed: entry.open,
          onPress: () => setOpenEffect((open) => studioEffectToggled(entry.effect, open)),
        },
      ];
    }
    if (entry.kind === 'background-section') {
      return [
        {
          key: `background.${entry.section}`,
          label: translate(lang, SECTION_LABELS[entry.section]),
          probe: `background:${entry.section}`,
          glyph: SECTION_GLYPHS[entry.section](),
          pressed: entry.open,
          onPress: () => backgroundTools.onSection(entry.section),
        },
      ];
    }
    if (entry.kind === 'background-action') {
      return [
        {
          key: `background.action.${entry.action}`,
          label: translate(lang, BACKGROUND_LABELS[entry.action]),
          probe: `object:${entry.action}`,
          glyph: <ObjectActionMark action={entry.action} />,
          ...(entry.action === 'remove' ? { destructive: true } : {}),
          onPress: backgroundHandlers[entry.action],
        },
      ];
    }
    if (entry.kind === 'object-section') {
      return [
        {
          key: `section.${entry.section}`,
          label: translate(lang, STUDIO_INLINE_SECTION_KEYS[entry.section]),
          probe: `section:${entry.section}`,
          glyph: <InlineSectionMark section={entry.section} />,
          pressed: entry.open,
          onPress: () => editing.onSection(entry.section),
        },
      ];
    }
    if (entry.kind === 'exit-object' || entry.kind === 'exit-tool' || entry.kind === 'exit-edit') return [];
    const action = actions.find((candidate) => candidate.id === entry.action);
    return action === undefined
      ? []
      : [
          {
            key: `action.${action.id}`,
            label: action.label,
            probe: `object:${action.id}`,
            glyph: <ObjectActionMark action={action.id} />,
            ...(action.destructive === true ? { destructive: true } : {}),
            onPress: action.onSelect,
          },
        ];
  });
  const exits: Record<'exit-tool' | 'exit-object' | 'exit-edit', StudioColumnTile> = {
    'exit-edit': {
      key: 'exit.edit',
      label: translate(lang, 'story.studio.background.tools.leave'),
      probe: 'edit:exit',
      glyph: <Glyph name="x" size={18} />,
      onPress: () => {
        setTouched(null);
        editing.onExit();
      },
    },
    'exit-tool': {
      key: 'exit.background',
      label: translate(lang, 'story.studio.background.tools.leave'),
      probe: 'background:exit',
      glyph: <Glyph name="x" size={18} />,
      onPress: backgroundTools.onExit,
    },
    'exit-object': {
      key: 'exit.object',
      label: translate(lang, 'story.studio.object.deselect'),
      probe: 'deselect',
      glyph: <Glyph name="x" size={18} />,
      onPress: () => {
        setTouched(null);
        objects.onDeselect();
      },
    },
  };
  const exitEntry = entries.find(
    (entry): entry is Extract<typeof entry, { kind: 'exit-tool' | 'exit-object' | 'exit-edit' }> => entry.kind === 'exit-tool' || entry.kind === 'exit-object' || entry.kind === 'exit-edit',
  );
  const exit: StudioColumnTile | null = exitEntry === undefined ? null : exits[exitEntry.kind];

  const footHandlers: Record<StudioTrailingFoot, (() => void) | null> = { time: timeline.onToggle, undo: history.onUndo, redo: history.onRedo };
  const footGlyphs: Record<StudioTrailingFoot, ReactNode> = { time: <TimeMark size={20} />, undo: <UndoMark size={20} />, redo: <RedoMark size={20} /> };
  const footKinds: readonly StudioTrailingFoot[] = timeline.open ? ['time'] : studioTrailingFoot(focus, timeline.onToggle !== null);
  const foot = footKinds.flatMap((kindOf): StudioColumnTile[] => {
    const onPress = footHandlers[kindOf];
    return onPress === null
      ? []
      : [{ key: kindOf, label: translate(lang, FOOT_LABELS[kindOf]), probe: kindOf, glyph: footGlyphs[kindOf], onPress, ...(kindOf === 'time' ? { pressed: timeline.open } : {}) }];
  });

  const trailing = (
    <StudioTrailingColumn
      lang={lang}
      locked={locked}
      label={
        focus.kind === 'background'
          ? translate(lang, 'story.studio.background.tools')
          : actionsId !== null
            ? translate(lang, 'story.studio.object.options', { name: objects.nameOf(actionsId) })
            : translate(lang, 'story.studio.effect.column')
      }
      options={options}
      exit={exit}
      foot={foot}
      hidden={hidden}
    />
  );

  const carousel =
    carouselEffect === null || page.background === null ? null : (
      <Suspense fallback={null}>
        <StudioEffectCarousel lang={lang} effect={carouselEffect} onClose={() => setOpenEffect(null)}>
          {carouselEffect === 'opening' ? (
            <StudioTransitionRows lang={lang} opening={page.opening ?? null} closing={page.closing ?? null} onChoose={choose} locked={locked} />
          ) : (
            <StudioVisualEffects
              lang={lang}
              source={page.background.previewUrl}
              aspectRatio={page.background.aspectRatio}
              filter={page.background.filter ?? null}
              onChoose={choose}
              locked={locked}
              render={thumbnails}
            />
          )}
        </StudioEffectCarousel>
      </Suspense>
    );

  const backgroundActions: readonly StudioObjectAction[] = studioBackgroundMenuActions({ offersPhoto: kind !== 'REEL', overlayFree: page.overlay === null }).map((action) => ({
    id: action,
    label: translate(lang, BACKGROUND_LABELS[action]),
    glyph: createElement(ObjectActionMark, { action }),
    ...(action === 'remove' ? { destructive: true } : {}),
    onSelect: backgroundHandlers[action],
  }));

  const backgroundMenu =
    menuLayer.value === null || page.background === null ? null : (
      <Suspense fallback={null}>
        <StudioObjectMenu
          label={translate(lang, 'story.studio.background.menu.title')}
          title={translate(lang, 'story.studio.background.menu.title')}
          point={menuLayer.value}
          actions={backgroundActions}
          onClose={() => setMenuAt(null)}
          leaving={menuLayer.leaving}
        />
      </Suspense>
    );

  return {
    trailing,
    carousel,
    onSelectObject: (id) => {
      setTouched(id);
      if (id !== null) setOpenEffect(null);
    },
    onBackgroundMenu: page.background === null || locked || retouching || tool !== null ? undefined : setMenuAt,
    backgroundMenu,
  };
}
