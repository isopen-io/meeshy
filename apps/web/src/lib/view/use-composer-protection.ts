import { useMemo, useState, type CSSProperties } from 'react';

import type { ImposedReplyProtection } from '@meeshy/shared/utils/reply-protection-contagion';

import { composerAccentOf, type ComposeProtection } from '@/lib/send/compose-protection';
import { composerChromeAccentStyle, composerIconTintStyle } from '@/lib/send/composer-accent';
import { comboOf, protectionOfCombo, type WandCombo } from '@/lib/send/composer-wand';
import type { ComposerDraft } from '@/lib/send/draft-store';
import type { StickyProtection } from '@/lib/send/protection-preference';
import { contaminatedComposeProtection, imposedLocksOf, type ImposedLocks } from '@/lib/send/reply-contagion';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * LA PROTECTION DU COMPOSEUR (#6175, #7667, #8306, #8557), extraite de `composer.tsx` pour la barre sur une ligne
 * (#24424) : la baguette lit et écrit une COMBINAISON (`WandCombo`), le composeur envoie une `ComposeProtection`.
 *
 * - La préférence de la conversation (#8306) prime sur le brouillon ; un brouillon d'avant #7667 portant flou ET vue
 *   unique garde la vue unique, plus forte.
 * - `effective` est la protection de l'utilisateur RECOUVERTE de ce que la citation impose (#8557) : c'est elle que
 *   la baguette montre et que l'envoi porte ; `protection` seule est rapportée au brouillon.
 * - Après un envoi, éphémère, flou et vue unique restent armés (ils décrivent la conversation) ; les effets
 *   décoratifs décrivent CE message et repartent à zéro.
 */
export type ComposerProtection = {
  readonly protection: ComposeProtection;
  readonly effective: ComposeProtection;
  readonly locks: ImposedLocks;
  /** La combinaison de l'utilisateur (ce qu'il a coché, sans ce que la citation impose). */
  readonly own: WandCombo;
  /** Ce que la baguette montre coché : la combinaison effective. */
  readonly shown: WandCombo;
  readonly apply: (combo: WandCombo) => void;
  readonly resetAfterSend: () => void;
  readonly chromeStyle: CSSProperties;
  /** La protection dominante dite au lecteur d'écran (la couleur ne se voit pas). */
  readonly announcement: string | undefined;
  readonly accent: ReturnType<typeof composerAccentOf>;
};

const ANNOUNCEMENT_KEYS = {
  ephemeral: 'composer.protection.ephemeral.state',
  viewOnce: 'composer.viewOnce.active',
  blur: 'composer.protection.blur.state',
} as const;

export function useComposerProtection(input: {
  readonly stickyProtection: StickyProtection | null | undefined;
  readonly draft: ComposerDraft | null | undefined;
  readonly imposed: ImposedReplyProtection;
  readonly language: InterfaceLanguage;
}): ComposerProtection {
  const [protection, setProtection] = useState<ComposeProtection>(() => {
    const armed = input.stickyProtection ?? input.draft?.protection;
    const effectFlags = input.draft?.protection.effectFlags ?? 0;
    return {
      ...(armed?.ephemeralSeconds === undefined ? {} : { ephemeralSeconds: armed.ephemeralSeconds }),
      ...(armed?.blurred === true && armed.viewOnce !== true ? { blurred: true } : {}),
      ...(armed?.viewOnce === true ? { viewOnce: true } : {}),
      ...(effectFlags === 0 ? {} : { effectFlags }),
    };
  });
  const { imposed, language } = input;
  const effective = useMemo(() => contaminatedComposeProtection(protection, imposed), [protection, imposed]);
  const own = useMemo(() => comboOf(protection), [protection]);
  const shown = useMemo(() => comboOf(effective), [effective]);
  const accent = composerAccentOf(effective);
  const announcementKey = accent === 'ephemeral' || accent === 'viewOnce' || accent === 'blur' ? ANNOUNCEMENT_KEYS[accent] : undefined;
  return {
    protection,
    effective,
    locks: imposedLocksOf(imposed),
    own,
    shown,
    apply: (combo) => setProtection(protectionOfCombo(combo)),
    resetAfterSend: () =>
      setProtection((current) => (current.effectFlags === undefined ? current : protectionOfCombo(comboOf({ ...current, effectFlags: 0 })))),
    chromeStyle: { ...composerChromeAccentStyle(accent), ...composerIconTintStyle(accent) },
    announcement: announcementKey === undefined ? undefined : translate(language, announcementKey),
    accent,
  };
}
