import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyToggleRow } from '@/components/kit/meeshy-toggle-row';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { LinksGlyph } from '@/routes/links-parts';

/**
 * **« ACTIF », SOUS LE BILLET** — miroir de la `MeeshyToggleRow` d'iOS
 * (`ShareLinkDetailView`, `TrackingLinkDetailView`, `CommunityLinkDetailView`) :
 * la bascule d'un lien n'est pas une action de la rangée du billet, c'est son
 * état, posé en interrupteur sous lui.
 */
export function LinkActiveRow({
  language,
  isActive,
  tint,
  disabled,
  title,
  inactiveHint,
  onToggle,
}: {
  readonly language: InterfaceLanguage;
  readonly isActive: boolean;
  readonly tint: string;
  readonly disabled: boolean;
  readonly title?: string | undefined;
  readonly inactiveHint?: string | undefined;
  readonly onToggle: () => void;
}) {
  return (
    <div className="overflow-hidden rounded-card" style={{ backgroundColor: 'var(--color-ios-card)' }}>
      <MeeshyToggleRow
        title={title ?? translate(language, 'links.status.active')}
        subtitle={isActive ? undefined : inactiveHint}
        accessory={{ type: 'toggle', isOn: isActive }}
        tone="theme"
        tint={tint}
        disabled={disabled}
        onAction={onToggle}
        data={{ 'data-links-active-toggle': '' }}
      />
    </div>
  );
}

/** Supprimer, en bas de la fiche, comme le bouton destructif d'iOS : jamais dans la rangée du billet. */
export function LinkDeleteButton({
  label,
  disabled,
  marker,
  onPress,
}: {
  readonly label: string;
  readonly disabled: boolean;
  readonly marker: `data-${string}`;
  readonly onPress: () => void;
}) {
  return (
    <MeeshyButton
      kind="outline"
      isDestructive
      width="fill"
      title={label}
      glyph={<LinksGlyph name="trash" size={18} />}
      disabled={disabled}
      onPress={onPress}
      data={{ [marker]: '' }}
    />
  );
}
