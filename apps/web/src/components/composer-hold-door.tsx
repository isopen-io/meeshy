import { useRef, type ReactNode } from 'react';

import { useLongPress } from '@/lib/view/long-press';

/**
 * UNE PORTE DE LA BARRE SUR UNE LIGNE (#24424) — jumelle de `ComposerHoldButton` (iOS) : un toucher fait son geste,
 * l'appui long en fait un second (E4, F2, F5, G5, A2). L'appui long a toujours un autre chemin, nommé (J1) : la touche
 * Menu ou Maj+F10 au clavier, et `aria-description` le dit au lecteur d'écran.
 *
 * La cible fait 44 × 44 (J2), le glyphe se dessine à sa taille dans le champ. Le pointeur posé n'enlève pas le focus
 * au champ : on touche une porte sans fermer le clavier.
 */
export function ComposerHoldDoor({
  label,
  holdHint,
  onTap,
  onHold,
  expanded,
  controls,
  data,
  children,
}: {
  readonly label: string;
  /** Ce que fait l'appui long, dit au lecteur d'écran ; absent ⇒ aucun appui long. */
  readonly holdHint?: string;
  readonly onTap: () => void;
  readonly onHold?: (() => void) | null;
  readonly expanded?: boolean;
  readonly controls?: string;
  readonly data: Readonly<Record<`data-${string}`, string>>;
  readonly children: ReactNode;
}) {
  const held = useRef(false);
  const holding = useRef(false);
  const hold = onHold ?? null;
  const longPress = useLongPress({
    enabled: hold !== null,
    onOpen: () => {
      held.current = holding.current;
      hold?.();
    },
  });
  const release = () => {
    holding.current = false;
    longPress.onPointerUp();
  };
  return (
    <button
      type="button"
      {...longPress}
      onPointerDown={(event) => {
        event.preventDefault();
        holding.current = event.button === 0;
        held.current = false;
        longPress.onPointerDown(event);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onClick={() => {
        if (held.current) {
          held.current = false;
          return;
        }
        onTap();
      }}
      aria-label={label}
      {...(expanded === undefined ? {} : { 'aria-expanded': expanded })}
      {...(controls === undefined ? {} : { 'aria-controls': controls })}
      {...(hold === null || holdHint === undefined ? {} : { 'aria-keyshortcuts': 'Shift+F10', 'aria-description': holdHint })}
      {...data}
      className="relative -my-px grid size-11 shrink-0 place-items-center self-end rounded-full active:opacity-70 focus-visible:outline-2 focus-visible:outline-offset-[-4px]"
      style={{ color: 'var(--composer-icon)', touchAction: 'manipulation', WebkitTouchCallout: 'none', userSelect: 'none', outlineColor: 'var(--accent)' }}
    >
      {children}
    </button>
  );
}
