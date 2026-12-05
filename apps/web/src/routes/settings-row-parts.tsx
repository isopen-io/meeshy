import type { CSSProperties, ReactNode } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import type { GlyphName } from '@/components/glyphs';
import { SETTINGS_GLYPHS, type SettingsGlyphName } from '@/components/glyphs-settings';
import { SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { InfoNoted, type InfoHint } from '@/components/info-hint';
import { MeeshySkeleton, meeshySkeletonLineRatio } from '@/components/kit/meeshy-skeleton';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';

export type IconSpec = { readonly set: 'socle'; readonly name: GlyphName } | { readonly set: 'ecran'; readonly name: SettingsGlyphName };

export function IconOf({ icon, size }: { readonly icon: IconSpec; readonly size: number }) {
  return icon.set === 'socle' ? <Glyph name={icon.name} size={size} /> : <GlyphSvg glyph={SETTINGS_GLYPHS[icon.name]} size={size} />;
}

export const SECTION_ICON = (icon: IconSpec) => <IconOf icon={icon} size={12} />;

/** Les clés de l'écran — aucune ne prend de paramètre, ce qui rend `translate` appelable sur leur union. */
export type SettingsKey = Extract<InterfaceCatalogKey, `settings.${string}`>;

export const upper = (language: InterfaceLanguage, key: SettingsKey): string => translate(language, key).toLocaleUpperCase(language);

export const ROW_CLASS = 'btn-press-fade flex items-center gap-3 px-3.5 py-2.5 text-start focus-visible:outline-2';
export const ROW_STYLE = { minHeight: 52, outlineColor: 'var(--color-ios-brand)' } as const;

/** Une rangée qui pousse un écran répond au toucher avant que l'écran arrive (iso `SettingsBlockView`). */
export const ROW_LINK = { className: ROW_CLASS, style: ROW_STYLE, onClick: () => impact('light') } as const;

/** La note d'une rangée (#17587) : la QUESTION que le (i) nomme et la réponse, deux clés du catalogue. */
export type RowNoteKeys = { readonly question: SettingsKey; readonly text: SettingsKey };

export const rowNote = (language: InterfaceLanguage, keys: RowNoteKeys | undefined): InfoHint | undefined =>
  keys === undefined ? undefined : { label: translate(language, keys.question), text: translate(language, keys.text), glyph: SETTINGS_GLYPHS.info };

/** `note` ne se pose que sur une rangée qui n'est PAS un lien : le (i) est un bouton (#17587). */
export function RowText({
  label,
  caption,
  captionId,
  note,
  noteId,
}: {
  readonly label: string;
  /** La phrase LUE AU REPOS (règle 7 de l'épure, #17594) : ce que fait un réglage propre à Meeshy. `note` ne porte alors que le détail secondaire. */
  readonly caption?: string;
  readonly captionId?: string;
  readonly note?: InfoHint;
  readonly noteId?: string;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <InfoNoted note={note} inline {...(noteId === undefined ? {} : { noteId })}>
        <span className="block break-words text-body font-medium" style={{ color: SECTION_INK }}>
          {label}
        </span>
      </InfoNoted>
      {caption === undefined ? null : (
        <span id={captionId} data-row-caption className="text-caption" style={{ color: SECTION_INK_2 }}>
          {caption}
        </span>
      )}
    </span>
  );
}

export function Chevron() {
  return (
    <span aria-hidden="true" className="shrink-0" style={{ color: SECTION_INK_2 }}>
      <GlyphSvg glyph={SETTINGS_GLYPHS.caretRight} size={12} className="rtl:-scale-x-100" />
    </span>
  );
}

export function SettingsRowsSkeleton({ count, label, marker }: { readonly count: number; readonly label: string; readonly marker?: `data-${string}` }) {
  return (
    <div aria-busy="true" className="grid" {...(marker === undefined ? {} : { [marker]: '' })}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: count }, (_, index) => (
        <span key={index} aria-hidden="true" className="flex items-center px-3.5" style={{ minHeight: 52 }}>
          <MeeshySkeleton shape={{ kind: 'line', widthRatio: meeshySkeletonLineRatio(index) }} />
        </span>
      ))}
    </div>
  );
}

export function SettingsCardsSkeleton({ label, marker }: { readonly label: string; readonly marker: `data-${string}` }) {
  return (
    <div role="status" aria-label={label} className="grid gap-2" {...{ [marker]: '' }}>
      {[0, 1].map((index) => (
        <MeeshySkeleton key={index} shape={{ kind: 'card', aspect: 4, radius: 20 }} />
      ))}
    </div>
  );
}

export const INFORM_FADE = { '--layer-shift': '0 0', '--layer-scale': '1' } as CSSProperties;

export function OfflineFade({ online, children }: { readonly online: boolean; readonly children: ReactNode }) {
  const presence = useLayerPresence(online ? null : true);
  if (presence.value === null) return null;
  return <div {...layerMotion(presence.leaving, INFORM_FADE)}>{children}</div>;
}
