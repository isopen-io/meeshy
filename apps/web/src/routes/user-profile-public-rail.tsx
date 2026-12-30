import { useEffect, useRef } from 'react';

import { MeeshyKeyLegend, type MeeshyKeyCombo } from '@/components/kit/meeshy-key-hint';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { screenGestureYields, shortcutYieldsToTarget } from '@/lib/view/shortcut-scope';
import { ProfileCardSection } from '@/routes/user-profile-card';

const key = (character: string): MeeshyKeyCombo => [{ character }];

const POST_CARDS = '[data-profile-posts] [data-feed-card-id]';

/** J et K : la publication d'après ou d'avant celle qui porte le focus — la première au premier appui. */
function walkPosts(step: 1 | -1): void {
  const cards = [...document.querySelectorAll<HTMLElement>(POST_CARDS)];
  if (cards.length === 0) return;
  const at = cards.findIndex((card) => card.contains(document.activeElement));
  const next = cards[at === -1 ? 0 : Math.min(cards.length - 1, Math.max(0, at + step))];
  if (next === undefined) return;
  if (!next.hasAttribute('tabindex')) next.tabIndex = -1;
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: 'nearest' });
}

/**
 * **LE RAIL DE LA PAGE PUBLIQUE, SUR GRAND ÉCRAN** (#19169, `Web-Public.jpg`) — copier son lien, son QR, et les
 * raccourcis clavier. Un raccourci PRESSE la rangée qu'il annonce : un seul chemin, un seul retour. Il cède au
 * champ qui a le focus, à une feuille ouverte et à toute touche modifiée (`lib/view/shortcut-scope.ts`).
 */
export function PublicProfileRail({
  language,
  username,
  name,
  onCopied,
  onSignIn,
}: {
  readonly language: InterfaceLanguage;
  readonly username: string;
  readonly name: string;
  readonly onCopied: (message: string, tone: 'neutral' | 'error') => void;
  readonly onSignIn: () => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const press = (row: 'copy' | 'qr') => rail.current?.querySelector<HTMLElement>(`[data-profile-card-${row}]`)?.click();
    const run: Readonly<Record<string, () => void>> = { m: onSignIn, c: () => press('copy'), q: () => press('qr'), j: () => walkPosts(1), k: () => walkPosts(-1) };
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      const action = run[event.key.toLowerCase()];
      if (action === undefined) return;
      if (shortcutYieldsToTarget({ target: event.target, key: event.key })) return;
      if (screenGestureYields({ target: event.target, layerOpen: document.querySelector('dialog[open]') !== null })) return;
      event.preventDefault();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSignIn]);
  return (
    <div ref={rail} data-profile-public-rail="" className="grid min-w-0 gap-3">
      <ProfileCardSection language={language} username={username} name={name} onSend={undefined} onCopied={onCopied} />
      <MeeshyKeyLegend
        items={[
          { id: 'signin', combos: [key('M')], title: translate(language, 'userProfile.signin.cta') },
          { id: 'copy', combos: [key('C')], title: translate(language, 'userProfile.relation.links.copy') },
          { id: 'qr', combos: [key('Q')], title: translate(language, 'userProfile.relation.links.qr') },
          { id: 'posts', combos: [key('J'), key('K')], title: translate(language, 'userProfile.tab.posts'), startsGroup: true },
        ]}
      />
    </div>
  );
}
