import type { ReactNode, Ref } from 'react';

import { CHROME_ACTION_HIT_CLASS } from '@/components/chrome-action';
import { Glyph } from '@/components/glyph';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { BackGlyph, GLYPH_SIZE, SCREEN_HEADER_HEIGHT } from '@/components/ui-chrome';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { returnToOrigin } from '@/lib/view/header-back';
import { Link } from '@/routes/route-table';

/**
 * **LA COQUILLE COMMUNE DES ÉCRANS DE STORIES** (#6149) — extraite de
 * `routes/stories.tsx` (#6080) pour que `/stories/mine` puisse l'importer
 * SANS tirer `StoriesScreen` (`useStoryTray`, `groupStoriesByAuthor`,
 * `useSearch`…) dans son propre chunk : chaque route est son propre
 * `import()` (`route-table.tsx`), et importer un export NOMMÉ de
 * `routes/stories.tsx` depuis un AUTRE point d'entrée aurait lié tout ce
 * module — le rail complet — au listing « Mes stories », qui n'en a besoin
 * d'aucune ligne.
 */
/**
 * `action` — le geste d'en-tête propre à l'écran (le (+) « Créer une story »
 * de « Mes stories », `MyStoriesView.swift:174-186`), posé en FIN de ligne :
 * le début porte déjà le retour. `titleRef` — le point de chute du focus
 * quand l'élément qui l'avait quitte l'écran (une rangée supprimée) : le titre
 * devient alors focalisable par programme (`tabIndex={-1}`), jamais au
 * clavier.
 */
export function StoriesHeader({
  language,
  title,
  action,
  titleRef,
}: {
  readonly language: InterfaceLanguage;
  readonly title: string;
  readonly action?: ReactNode;
  readonly titleRef?: Ref<HTMLHeadingElement>;
}) {
  return (
    <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: SCREEN_HEADER_HEIGHT }}>
      <Link
        to="list"
        replace
        onClick={returnToOrigin}
        aria-label={translate(language, 'pending.back')}
        className={CHROME_ACTION_HIT_CLASS}
        style={{ color: 'var(--color-ios-brand)' }}
      >
        <BackGlyph />
      </Link>
      <h1
        ref={titleRef}
        {...(titleRef === undefined ? {} : { tabIndex: -1 })}
        className="min-w-0 flex-1 truncate text-body font-semibold focus:outline-none"
        style={{ color: 'var(--color-ios-ink)' }}
      >
        {title}
      </h1>
      {action}
    </header>
  );
}

export function StoriesLoading({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <p role="status" className="py-8 text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
      {translate(language, 'stories.loading')}
    </p>
  );
}

export function StoriesLoadError({
  language,
  onRetry,
  retrying = false,
}: {
  readonly language: InterfaceLanguage;
  readonly onRetry: () => void;
  readonly retrying?: boolean;
}) {
  return (
    <div className="grid justify-items-center gap-3 py-8">
      <p role="alert" className="text-center text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translate(language, 'stories.error')}
      </p>
      <MeeshyButton
        title={translate(language, 'common.retry')}
        kind="tinted"
        size={44}
        onPress={onRetry}
        isPending={retrying}
        pendingLabel={translate(language, 'stories.loading')}
      />
    </div>
  );
}

export function StoriesCreateAction({ language, mine = false }: { readonly language: InterfaceLanguage; readonly mine?: boolean }) {
  return (
    <Link
      to="storyCompose"
      aria-label={translate(language, 'stories.create')}
      data-stories-create
      {...(mine ? { 'data-my-stories-create': '' } : {})}
      className={`btn-press ${CHROME_ACTION_HIT_CLASS}`}
    >
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-full text-ios-on-brand" style={{ background: 'var(--color-ios-brand)' }}>
        <Glyph name="plus" size={GLYPH_SIZE.md} />
      </span>
    </Link>
  );
}
