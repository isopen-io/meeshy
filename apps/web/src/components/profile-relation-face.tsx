import { useEffect, useId, useState } from 'react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { fillProfileNext, loadedProfileNextCatalog, loadProfileNextCatalog, type ProfileNextCatalog } from '@/lib/i18n-profile-next-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { relationLevelIcon, relationLevelLabel, relationLevelTint } from '@/lib/relations/level-labels';
import type { CircleLadder, NextCircleStep, RelationActionId } from '@/lib/profile/relation-face';

/**
 * **LES PIÈCES DE LA FACE ACTIONS D'UN AUTRE** (#18879, chantier #18857) — faites du kit : l'écriture est
 * une action libellée (K32), ce que le cercle ferme est une rangée verrouillée (K37) qui dit le cercle
 * qui l'ouvre, et « Notre cercle » dit le niveau accordé de chaque côté.
 *
 * Ces composants ne décident d'AUCUN accès : ils peignent les verdicts de `relationActionsOf` /
 * `circleLadderOf`, eux-mêmes projection du verdict servi par la passerelle.
 */

const ACT_LABEL: Readonly<Record<RelationActionId, InterfaceCatalogKey>> = {
  write: 'userProfile.relation.act.write',
  call: 'userProfile.relation.act.call',
  talkie: 'userProfile.relation.act.talkie',
  together: 'userProfile.relation.act.together',
  bring: 'userProfile.relation.act.bring',
  location: 'userProfile.relation.act.location',
  battery: 'userProfile.relation.act.battery',
  unreachable: 'userProfile.relation.act.unreachable',
};

function useProfileNextCatalog(language: InterfaceLanguage): ProfileNextCatalog | null {
  const [catalog, setCatalog] = useState(() => loadedProfileNextCatalog(language));
  useEffect(() => {
    let live = true;
    loadProfileNextCatalog(language).then(
      (ready) => {
        if (live) setCatalog(ready);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language]);
  return catalog;
}

export function ProfileNextCircles({ language, steps, name }: { readonly language: InterfaceLanguage; readonly steps: readonly NextCircleStep[]; readonly name: string }) {
  const headingId = useId();
  const catalog = useProfileNextCatalog(language);
  if (steps.length === 0 || catalog === null) return null;
  const list = (step: NextCircleStep): string | null => {
    if (step.level === 'BLOOD') return fillProfileNext(catalog, 'profileNext.BLOOD.opens');
    if (step.opens.length === 0) return null;
    return fillProfileNext(catalog, 'profileNext.opens', { list: new Intl.ListFormat(language, { type: 'conjunction' }).format(step.opens.map((id) => translate(language, ACT_LABEL[id]))) });
  };
  return (
    <section data-profile-next-circles="" aria-labelledby={headingId} className="grid gap-3">
      <h2 id={headingId} className="text-caption font-bold uppercase tracking-wide" style={{ color: 'var(--color-ios-ink-secondary, inherit)' }}>
        {fillProfileNext(catalog, 'profileNext.title')}
      </h2>
      <MeeshyGlass tone="theme" className="grid gap-4 rounded-card p-4">
        {steps.map((step) => {
          const opens = list(step);
          return (
            <div key={step.level} data-next-circle={step.level} data-next={step.isNext ? '' : undefined} className="flex items-start gap-3" style={{ opacity: step.isNext ? 1 : 0.72 }}>
              <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full text-body" style={{ backgroundColor: `color-mix(in srgb, ${relationLevelTint(step.level)} ${step.isNext ? 28 : 14}%, transparent)` }}>
                {relationLevelIcon(step.level)}
              </span>
              <span className="grid min-w-0 gap-1">
                <span className="text-body font-bold">{fillProfileNext(catalog, `profileNext.${NEXT_KEY[step.level]}.title`)}</span>
                <span className="text-caption" style={{ color: 'var(--color-ios-ink-secondary, inherit)' }}>
                  {fillProfileNext(catalog, `profileNext.${NEXT_KEY[step.level]}.how`, { name })}
                </span>
                {opens === null ? null : <span className="text-caption font-semibold">{opens}</span>}
              </span>
            </div>
          );
        })}
      </MeeshyGlass>
    </section>
  );
}

const NEXT_KEY = { FRIEND: 'FRIEND', CLOSE: 'CLOSE', BLOOD: 'BLOOD', PUBLIC: 'FRIEND', COMMUNITY: 'FRIEND', ACQUAINTANCE: 'FRIEND' } as const;

/** « Notre cercle » : le niveau commun, ce que chacun accorde, et ce qui manque pour monter. */
export function CircleLadderCard({ language, ladder, name, compact = false }: { readonly language: InterfaceLanguage; readonly ladder: CircleLadder; readonly name: string; readonly compact?: boolean }) {
  const headingId = useId();
  const level = (value: Parameters<typeof relationLevelLabel>[1]) => relationLevelLabel(language, value);
  const missing = ladder.missing;
  const missingKey: InterfaceCatalogKey | null =
    missing === null
      ? null
      : missing.byViewer && missing.byTarget
        ? 'userProfile.relation.circle.byBoth'
        : missing.byViewer
          ? 'userProfile.relation.circle.byViewer'
          : 'userProfile.relation.circle.byTarget';
  return (
    <section data-relation-circle={ladder.level} {...(compact ? { 'aria-label': translate(language, 'userProfile.relation.circle.title') } : { 'aria-labelledby': headingId })} className={compact ? 'grid gap-1 px-1' : 'grid gap-2 rounded-card p-4'} style={compact ? undefined : { /* harmony-exempt: repli d'un jeton de charte défini (--color-ios-fill), jamais rendu */ backgroundColor: 'var(--color-ios-fill, rgba(127,127,127,.14))' }}>
      {compact ? null : (
        <>
          <h2 id={headingId} className="text-body font-bold">
            {translate(language, 'userProfile.relation.circle.title')}
          </h2>
          <p className="text-caption font-semibold">{translate(language, 'userProfile.relation.circle.common', { level: level(ladder.level) })}</p>
        </>
      )}
      <p data-relation-granted="viewer" className="text-caption">
        {translate(language, 'userProfile.relation.circle.grantedByYou', { level: level(ladder.grantedByViewer) })}
      </p>
      <p data-relation-granted="target" className="text-caption">
        {translate(language, 'userProfile.relation.circle.grantedByThem', { name, level: level(ladder.grantedByTarget) })}
      </p>
      <p data-relation-missing={missing === null ? 'none' : missing.level} className="text-caption">
        {missing === null || missingKey === null
          ? translate(language, 'userProfile.relation.circle.top')
          : translate(language, missingKey, { name, level: level(missing.level) })}
      </p>
    </section>
  );
}
