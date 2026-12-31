import { useEffect, useState } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { FEED_GLYPHS } from '@/components/glyphs-feed';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { InfoHintScope, InfoNoted } from '@/components/info-hint';
import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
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

export const ACT_LABEL: Readonly<Record<RelationActionId, InterfaceCatalogKey>> = {
  write: 'userProfile.relation.act.write',
  call: 'userProfile.relation.act.call',
  talkie: 'userProfile.relation.act.talkie',
  together: 'userProfile.relation.act.together',
  bring: 'userProfile.relation.act.bring',
  location: 'userProfile.relation.act.location',
  battery: 'userProfile.relation.act.battery',
  unreachable: 'userProfile.relation.act.unreachable',
};

export function useProfileNextCatalog(language: InterfaceLanguage): ProfileNextCatalog | null {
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
  const catalog = useProfileNextCatalog(language);
  if (steps.length === 0 || catalog === null) return null;
  const list = (step: NextCircleStep): string | null => {
    if (step.level === 'BLOOD') return fillProfileNext(catalog, 'profileNext.BLOOD.opens');
    if (step.opens.length === 0) return null;
    return fillProfileNext(catalog, 'profileNext.opens', { list: new Intl.ListFormat(language, { type: 'conjunction' }).format(step.opens.map((id) => translate(language, ACT_LABEL[id]))) });
  };
  return (
    <section data-profile-next-circles="" aria-label={fillProfileNext(catalog, 'profileNext.title')} className="grid gap-3">
      <MeeshySectionHeader title={fillProfileNext(catalog, 'profileNext.title')} level={2} />
      <MeeshyGlass tone="theme" className="grid gap-4 rounded-card p-4">
        <InfoHintScope>
          {steps.map((step) => {
            const opens = list(step);
            const title = fillProfileNext(catalog, `profileNext.${NEXT_KEY[step.level]}.title`);
            const how = fillProfileNext(catalog, `profileNext.${NEXT_KEY[step.level]}.how`, { name });
            return (
              <div key={step.level} data-next-circle={step.level} data-next={step.isNext ? '' : undefined} className="flex items-start gap-3">
                <span aria-hidden="true" className="grid size-9 shrink-0 place-items-center rounded-full text-body" style={{ opacity: step.isNext ? 1 : 0.72, backgroundColor: `color-mix(in srgb, ${relationLevelTint(step.level)} ${step.isNext ? 28 : 14}%, transparent)` }}>
                  {relationLevelIcon(step.level)}
                </span>
                <span className="grid min-w-0 flex-1 gap-1">
                  {step.isNext ? (
                    <>
                      <span className="text-body font-bold">{title}</span>
                      <span className="text-caption" style={HOW_INK}>
                        {how}
                      </span>
                    </>
                  ) : (
                    <InfoNoted inline note={{ label: fillProfileNext(catalog, 'profileNext.how.question', { title }), text: how, glyph: SETTINGS_GLYPHS.info }}>
                      <span className="text-body font-bold" style={{ opacity: 0.72 }}>
                        {title}
                      </span>
                    </InfoNoted>
                  )}
                  {opens === null ? null : (
                    <span className="text-caption font-semibold" style={{ opacity: step.isNext ? 1 : 0.72 }}>
                      {opens}
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </InfoHintScope>
      </MeeshyGlass>
    </section>
  );
}

const HOW_INK = { color: 'var(--color-ios-ink-secondary, inherit)' } as const;

const NEXT_KEY = { FRIEND: 'FRIEND', CLOSE: 'CLOSE', BLOOD: 'BLOOD', PUBLIC: 'FRIEND', COMMUNITY: 'FRIEND', ACQUAINTANCE: 'FRIEND' } as const;

/** Ce qui manque pour monter, et qui doit l'accorder. */
export function circleMissingText(language: InterfaceLanguage, { missing }: CircleLadder, name: string): string {
  if (missing === null) return translate(language, 'userProfile.relation.circle.top');
  const key: InterfaceCatalogKey =
    missing.byViewer && missing.byTarget
      ? 'userProfile.relation.circle.byBoth'
      : missing.byViewer
        ? 'userProfile.relation.circle.byViewer'
        : 'userProfile.relation.circle.byTarget';
  return translate(language, key, { name, level: relationLevelLabel(language, missing.level) });
}

/** « Notre cercle », la rangée de la face Actions : ce qui manque pour monter, et la feuille qui le détaille (#19339). */
export function CircleSheetRow({ language, ladder, name, onOpen }: { readonly language: InterfaceLanguage; readonly ladder: CircleLadder; readonly name: string; readonly onOpen: () => void }) {
  return (
    <button
      type="button"
      data-relation-circle={ladder.level}
      data-relation-circle-open=""
      onClick={onOpen}
      className="btn-press flex min-h-11 w-full items-center gap-3 rounded-card px-3.5 py-3 text-start focus-visible:outline-2 focus-visible:outline-offset-2"
      style={{ backgroundColor: 'var(--color-ios-card)', outlineColor: 'var(--color-ios-brand)' }}
    >
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-body font-bold" style={{ color: 'var(--color-ios-ink)' }}>
          {translate(language, 'userProfile.relation.circle.title')}
        </span>
        <span data-relation-missing={ladder.missing?.level ?? 'none'} className="text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {circleMissingText(language, ladder, name)}
        </span>
      </span>
      <span style={{ color: 'var(--color-ios-ink-3)' }}>
        <GlyphSvg glyph={FEED_GLYPHS.caretRight} size={14} className="rtl:-scale-x-100" />
      </span>
    </button>
  );
}
