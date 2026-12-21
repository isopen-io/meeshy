import type { ReactNode } from 'react';

import { gameText } from '@/lib/view/game-copy';

import { GAME_WARM } from './game-surface';
import { MeeshyButton } from './kit/meeshy-button';

/**
 * LE GESTE DE FRAPPE, UN SEUL BOUTON (#25400) — la fiche de l'Héritage et le détail d'avant le jeu frappaient chacun
 * par leur bouton, l'un avec un rouet, l'autre sans. Les deux passent par ce bouton de verre du kit, comme iOS
 * (`GameActionButton`) : le libellé dit le geste puis « Frappe en cours », le rouet du kit dit l'attente, la gloire gagnée
 * se lit en fin de bouton et dans son nom accessible.
 */
export function GameMintButton({
  title,
  minting,
  disabled,
  onMint,
  marker,
  glory,
}: {
  readonly title: string;
  readonly minting: boolean;
  readonly disabled: boolean;
  readonly onMint: () => void;
  readonly marker: `data-${string}`;
  readonly glory?: { readonly text: string; readonly node: ReactNode } | undefined;
}) {
  const shown = minting ? gameText('game.mint.minting') : title;
  return (
    <MeeshyButton
      kind="glass"
      width="fill"
      tint={GAME_WARM}
      title={shown}
      accessibilityLabel={glory === undefined ? undefined : `${shown}, ${glory.text}`}
      trailing={glory?.node}
      isPending={minting}
      pendingLabel={gameText('game.mint.minting')}
      disabled={disabled}
      onPress={onMint}
      data={{ [marker]: '' }}
    />
  );
}
