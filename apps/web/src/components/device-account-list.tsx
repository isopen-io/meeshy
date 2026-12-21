import { useEffect, useRef, useState, type CSSProperties } from 'react';

import { Avatar } from '@/components/avatar';
import { Glyph } from '@/components/glyph';
import type { DeviceAccount } from '@/lib/api/accounts';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { LAYER_MOTION_MS, layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { useFocusSuccessor } from '@/lib/view/focus-successor';
import { prefersReducedMotion } from '@/lib/view/reduced-motion';
import { useRovingMenu } from '@/lib/view/roving-menu';

/**
 * LA LISTE DES COMPTES DE L'APPAREIL (#8286) — la MÊME sur l'écran de
 * connexion et dans « Changer de compte », miroir de `savedAccountRow`
 * (`LoginView.swift`) et de `AccountSwitcherSheet.swift` : avatar, nom,
 * @pseudo. Un compte GARDÉ s'ouvre sans mot de passe et le dit (« Connecté ») ;
 * le compte actuel le dit aussi, et ne se choisit pas.
 */
export function DeviceAccountList({
  language,
  accounts,
  activeId,
  isPreserved,
  onChoose,
  onForget,
  forgetPlacement = 'inline',
  focusFallback = noFallback,
}: {
  readonly language: InterfaceLanguage;
  readonly accounts: readonly DeviceAccount[];
  readonly activeId: string | null;
  readonly isPreserved: (userId: string) => boolean;
  readonly onChoose: (account: DeviceAccount) => void;
  /** Absent : la liste ne propose pas de retirer un compte (le compte actuel
   * n'en a jamais la croix). */
  readonly onForget?: (account: DeviceAccount) => void;
  /** `menu` : retirer passe par le ⋯ de la ligne (l'écran de connexion,
   * comme le menu contextuel de `LoginView`) ; `inline` : la croix. */
  readonly forgetPlacement?: 'inline' | 'menu';
  /** Où va le focus quand la ligne retirée n'a plus de voisine (#25452). */
  readonly focusFallback?: () => HTMLElement | null;
}) {
  const successor = useFocusSuccessor(focusFallback);
  const [leavingId, setLeavingId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ readonly id: string; readonly request: number } | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (exitTimer.current !== null) clearTimeout(exitTimer.current);
    },
    [],
  );

  function forget(account: DeviceAccount) {
    if (onForget === undefined || leavingId !== null) return;
    if (prefersReducedMotion()) {
      onForget(account);
      return;
    }
    setLeavingId(account.user.id);
    exitTimer.current = setTimeout(() => {
      exitTimer.current = null;
      setLeavingId(null);
      onForget(account);
    }, LAYER_MOTION_MS);
  }

  return (
    <ul ref={successor} aria-label={translate(language, 'accounts.list.label')} data-device-accounts className="grid w-full grid-cols-1 gap-2.5">
      {accounts.map((account) => {
        const name = account.user.displayName?.trim() || account.user.username;
        const isActive = account.user.id === activeId;
        const status = isActive
          ? translate(language, 'accounts.row.current')
          : isPreserved(account.user.id)
            ? translate(language, 'accounts.row.signed_in')
            : null;
        const forgetsByMenu = onForget !== undefined && !isActive && forgetPlacement === 'menu';
        const leaving = leavingId === account.user.id;
        const card: CSSProperties = {
          backgroundColor: 'var(--color-ios-card)',
          border: '1px solid color-mix(in srgb, var(--color-ios-ink-3) 25%, transparent)',
        };
        return (
          <li
            key={account.user.id}
            className={forgetsByMenu ? 'relative flex items-center rounded-[14px]' : 'flex items-center gap-2'}
            onContextMenu={
              forgetsByMenu
                ? (event) => {
                    event.preventDefault();
                    setContextMenu((current) => ({ id: account.user.id, request: (current?.request ?? 0) + 1 }));
                  }
                : undefined
            }
            {...(leaving
              ? layerMotion(true, { '--layer-shift': '0 0', '--layer-scale': '0.96', ...(forgetsByMenu ? card : {}) } as CSSProperties)
              : { style: forgetsByMenu ? card : undefined })}
          >
            <button
              type="button"
              data-device-account={account.user.username}
              aria-current={isActive ? 'true' : undefined}
              disabled={isActive}
              onClick={() => onChoose(account)}
              className={`btn-press flex min-w-0 flex-1 items-center gap-3 rounded-[14px] px-4 py-3 text-start focus-visible:outline-2${forgetsByMenu ? ' pe-11' : ''}`}
              style={{ minHeight: 60, outlineColor: 'var(--color-ios-brand)', ...(forgetsByMenu ? {} : card) }}
            >
              <DeviceAccountFace account={account} />
              {status === null ? null : (
                <span className="flex shrink-0 items-center gap-1 text-caption font-semibold" style={{ color: 'var(--color-ios-brand)' }}>
                  {isActive ? <Glyph name="check" size={14} /> : null}
                  {status}
                </span>
              )}
            </button>
            {onForget === undefined || isActive ? null : forgetsByMenu ? (
              <ForgetMenu
                label={translate(language, 'accounts.row.forget', { name })}
                username={account.user.username}
                openRequest={contextMenu?.id === account.user.id ? contextMenu.request : 0}
                onForget={() => forget(account)}
              />
            ) : (
              <button
                type="button"
                data-device-account-forget={account.user.username}
                aria-label={translate(language, 'accounts.row.forget', { name })}
                onClick={() => forget(account)}
                className="btn-press grid shrink-0 place-items-center rounded-full focus-visible:outline-2"
                style={{ width: 44, height: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
              >
                <Glyph name="x" size={16} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const noFallback = (): HTMLElement | null => null;

export function DeviceAccountFace({ account }: { readonly account: DeviceAccount }) {
  const name = account.user.displayName?.trim() || account.user.username;
  return (
    <>
      <Avatar initials={initialsOf(name)} color="var(--color-ios-brand)" size={44} {...(account.user.avatar ? { src: account.user.avatar } : {})} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
          {name}
        </span>
        <span className="truncate text-caption" style={{ color: 'var(--color-ios-ink-2)' }}>
          {`@${account.user.username}`}
        </span>
      </span>
    </>
  );
}

function ForgetMenu({
  label,
  username,
  openRequest,
  onForget,
}: {
  readonly label: string;
  readonly username: string;
  readonly openRequest: number;
  readonly onForget: () => void;
}) {
  const { open, setOpen, closeAndFocusButton, activeIndex, buttonRef, menuRef, itemRefs, onMenuKeyDown } = useRovingMenu({ itemCount: 1 });
  const presence = useLayerPresence(open ? true : null);
  useEffect(() => {
    if (openRequest > 0) setOpen(true);
  }, [openRequest]);
  return (
    <span className={`absolute end-0 top-1/2 -translate-y-1/2${presence.value === null ? '' : ' z-20'}`}>
      <button
        ref={buttonRef}
        type="button"
        data-device-account-more={username}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="btn-press grid place-items-center rounded-full focus-visible:outline-2"
        style={{ width: 44, height: 44, color: 'var(--color-ios-ink-2)', outlineColor: 'var(--color-ios-brand)' }}
      >
        <Glyph name="dotsThreeVertical" size={18} />
      </button>
      {presence.value === null ? null : (
        <div
          ref={menuRef}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          className="absolute end-0 top-full z-30 overflow-hidden rounded-card py-1 shadow-cast"
          {...layerMotion(presence.leaving, {
            '--layer-shift': '0 -4px',
            minWidth: 220,
            backgroundColor: 'var(--color-ios-card)',
            border: '1px solid var(--color-edge)',
          } as CSSProperties)}
        >
          <button
            ref={(element) => {
              itemRefs.current[0] = element;
            }}
            type="button"
            role="menuitem"
            tabIndex={activeIndex === 0 ? 0 : -1}
            onClick={() => {
              closeAndFocusButton();
              onForget();
            }}
            className="btn-press-fade flex w-full items-center px-4 text-start text-body"
            style={{ minHeight: 44, color: 'var(--ios-error)' }}
          >
            {label}
          </button>
        </div>
      )}
    </span>
  );
}
