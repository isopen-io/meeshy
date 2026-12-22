import type { CSSProperties } from 'react';

import { Glyph, GlyphSvg } from '@/components/glyph';
import { PROFILE_GLYPHS } from '@/components/glyphs-profile';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { RelationActionItem } from '@/lib/profile/relation-face';
import type { ProfileActionKind } from '@/lib/profile/relation';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';

const TALK_MOTION = { '--layer-scale': '0.6', '--layer-shift': '0 0' } as CSSProperties;

export type ProfileTalkWrite = RelationActionItem | 'legacy' | null;

export const openWriteOf = (items: readonly RelationActionItem[] | null, actions: readonly ProfileActionKind[]): ProfileTalkWrite => {
  if (items === null) return actions.includes('write') ? 'legacy' : null;
  return items.find((item) => item.id === 'write' && item.state === 'open') ?? null;
};

export function ProfileTalkButton({
  language,
  write,
  disabled,
  pending = false,
  onWrite,
}: {
  readonly language: InterfaceLanguage;
  readonly write: ProfileTalkWrite;
  readonly disabled: boolean;
  readonly pending?: boolean;
  readonly onWrite: () => void;
}) {
  const shown = useLayerPresence(write);
  if (shown.value === null) return null;
  const request = shown.value !== 'legacy' && shown.value.request === true;
  return (
    <span className="shrink-0" {...layerMotion(shown.leaving, TALK_MOTION)}>
      <MeeshyGlassButton
        kind="active"
        size={48}
        tone="theme"
        glyph={pending ? <MeeshyProgressRing progress={null} label={null} diameter={22} tint={{ solid: 'currentColor' }} /> : <GlyphSvg glyph={PROFILE_GLYPHS.chatCircle} size={22} />}
        label={translate(language, request ? 'userProfile.relation.act.writeRequest' : 'userProfile.relation.act.write')}
        disabled={disabled}
        onPress={onWrite}
        busy={pending}
        data={{ 'data-profile-talk': '' }}
      />
    </span>
  );
}

/** Sans compte, l'action principale se LIT « Se connecter », la clé en tête (#21914) : une capsule de verre du kit. */
export function ProfileSignInButton({ language, onSignIn }: { readonly language: InterfaceLanguage; readonly onSignIn: () => void }) {
  return (
    <span className="shrink-0">
      <MeeshyButton
        kind="glass"
        size={50}
        tint="var(--color-ios-brand)"
        glyph={<Glyph name="key" size={20} />}
        title={translate(language, 'userProfile.signin.cta')}
        onPress={onSignIn}
        data={{ 'data-profile-signin-cta': '' }}
      />
    </span>
  );
}
