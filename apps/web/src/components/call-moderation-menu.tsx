import '@/styles/call-button-press.css';
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import type { CallModeration } from '@/lib/calls/call-moderation';
import type { CallMember } from '@/lib/calls/call-store';
import { translateCallControls as t } from '@/lib/i18n-call-controls-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { layerMotion, useLayerPresence } from '@/lib/view/dialog-exit';
import { INFORM_FADE } from '@/lib/view/layer-presence';
import { useBackDismiss } from '@/lib/view/use-back-dismiss';

/**
 * **LE MENU DE MODÉRATION D'UN PARTICIPANT** (#8438) — posé sur sa tuile (vue
 * de groupe) et sur sa ligne de la liste des participants, pour qui MODÈRE
 * l'appel seulement (`useCallModeration`) : les autres ne le voient jamais.
 *
 * « Couper le micro » part aussitôt (la tuile se coupe, le moteur défait si la
 * passerelle refuse) ; « Retirer de l'appel » demande d'abord confirmation,
 * dans une alerte modale. Échap ferme ce qui est ouvert et rend le focus au
 * bouton qui l'a ouvert ; les flèches parcourent le menu.
 *
 * Chunk à part (`budgets.json` › `call_moderation_menu`), chargé seulement
 * chez qui modère (`call-moderation-slot.tsx`) : il n'importe RIEN de
 * `call_overlay` — ses glyphes lui sont remis.
 *
 * Le menu et l'alerte se posent à la racine de l'écran d'appel (portail) : un verre
 * (`backdrop-filter`) ou une liste qui défile les couperaient sinon.
 *
 * Le retour matériel de la coque Android les referme aussi (#8504) : chacun est
 * une couche de la pile (`useBackDismiss`), Échap compris. Passer du menu à
 * l'alerte garde la même couche. Ils entrent et repartent en fondu (#18314).
 */

const MENU_HEIGHT = 112;
const MENU_WIDTH = 224;
const EDGE = 8;

/** L'écran d'appel (une modale) quand il est là : ce qui en sort resterait hors de sa portée pour un lecteur d'écran. */
const layer = (): HTMLElement => document.querySelector<HTMLElement>('[data-call-screen]') ?? document.body;

/** Sous le bouton, aligné sur son bord sans jamais sortir de l'écran ; au-dessus quand la place manque en bas. */
function menuPlacement(trigger: HTMLElement | null | undefined, align: 'left' | 'right'): CSSProperties {
  if (trigger === null || trigger === undefined || typeof window === 'undefined') return { top: 0, right: 0 };
  const rect = trigger.getBoundingClientRect();
  const wanted = align === 'right' ? rect.right - MENU_WIDTH : rect.left;
  const side = { left: Math.min(Math.max(EDGE, wanted), window.innerWidth - MENU_WIDTH - EDGE) };
  return rect.bottom + MENU_HEIGHT + EDGE > window.innerHeight ? { ...side, bottom: window.innerHeight - rect.top + 4 } : { ...side, top: rect.bottom + 4 };
}

export type CallModerationGlyphs = { readonly more: ReactNode; readonly mute: ReactNode; readonly remove: ReactNode };

const ITEM = 'flex min-h-11 w-full items-center gap-3 rounded-field px-3 text-start text-body font-semibold transition-colors hover:bg-media-fill focus-visible:bg-media-fill motion-reduce:transition-none';

export function CallModerationMenu({
  member,
  language,
  moderation,
  glyphs,
  prominent = false,
  align = 'right',
}: {
  readonly glyphs: CallModerationGlyphs;
  readonly member: CallMember;
  readonly language: InterfaceLanguage;
  readonly moderation: CallModeration;
  readonly prominent?: boolean;
  readonly align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [placement, setPlacement] = useState<CSSProperties>({});
  const menuId = useId();
  const titleId = useId();
  const anchor = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const trigger = () => anchor.current?.querySelector<HTMLElement>('[data-call-moderate]');

  useEffect(() => {
    if (open) menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);
  useEffect(() => {
    if (confirming) dialog.current?.querySelector<HTMLElement>('[data-call-remove-cancel]')?.focus();
  }, [confirming]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!anchor.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const close = () => {
    setOpen(false);
    setConfirming(false);
    trigger()?.focus();
  };
  useBackDismiss(close, { held: true, escape: true, active: open || confirming });
  const menuLayer = useLayerPresence(open ? true : null);
  const alertLayer = useLayerPresence(confirming ? true : null);
  const onMenuKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };

  return (
    <div ref={anchor} className="relative" data-call-moderation={member.userId}>
      <button
        type="button"
        aria-label={t(language, 'callControls.moderate.menu', { name: member.name })}
        title={t(language, 'callControls.moderate.menu', { name: member.name })}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => {
          setPlacement(menuPlacement(trigger(), align));
          setOpen((value) => !value);
        }}
        className="call-button-press grid shrink-0 place-items-center rounded-full"
        data-call-moderate={member.userId}
      >
        <MeeshyGlassButtonFace glyph={glyphs.more} size={44} tone={prominent ? 'onLight' : 'deep'} />
      </button>
      {menuLayer.value !== null && typeof document !== 'undefined' ? createPortal(
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label={t(language, 'callControls.moderate.menu', { name: member.name })}
          onKeyDown={onMenuKey}
          className="glass-call-prominent fixed z-[225] flex w-56 flex-col gap-0.5 rounded-hero p-1.5 text-on-media"
          {...layerMotion(menuLayer.leaving, { '--layer-shift': '0 -4px', ...placement } as CSSProperties)}
          data-call-moderation-menu={member.userId}
        >
          {member.micMuted ? (
            <div role="menuitem" aria-disabled="true" tabIndex={-1} className={`${ITEM} opacity-60`}>
              {glyphs.mute}
              {t(language, 'callControls.mute.done')}
            </div>
          ) : (
            <button
              type="button"
              role="menuitem"
              className={ITEM}
              onClick={() => {
                moderation.mute(member.userId);
                close();
              }}
              data-call-mute={member.userId}
            >
              {glyphs.mute}
              {t(language, 'callControls.mute')}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className={ITEM}
            style={{ color: 'var(--ios-error)' }}
            onClick={() => {
              setOpen(false);
              setConfirming(true);
            }}
            aria-haspopup="dialog"
            data-call-remove={member.userId}
          >
            {glyphs.remove}
            {t(language, 'callControls.remove')}
          </button>
        </div>,
        layer(),
      ) : null}
      {alertLayer.value !== null && typeof document !== 'undefined' ? createPortal(
        <div className="fixed inset-0 z-[230] grid place-items-center p-4" inert={alertLayer.leaving} data-call-remove-confirm={member.userId}>
          <button type="button" aria-label={t(language, 'callControls.cancel')} tabIndex={-1} onClick={close} className="absolute inset-0" {...layerMotion(alertLayer.leaving, { ...INFORM_FADE, background: 'var(--color-scrim)' })} />
          <div
            ref={dialog}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            {...layerMotion(alertLayer.leaving)}
            className="glass-call-prominent relative flex w-full max-w-sm flex-col gap-3 rounded-sheet p-5 text-on-media"
          >
            <h2 id={titleId} className="text-body font-semibold">
              {t(language, 'callControls.remove.confirm', { name: member.name })}
            </h2>
            <p className="text-mini" style={{ color: 'var(--color-on-media-3)' }}>
              {t(language, 'callControls.remove.detail', { name: member.name })}
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={close} className="call-button-press min-h-11 rounded-full px-4 text-body font-semibold" style={{ background: 'var(--color-media-fill)' }} data-call-remove-cancel="">
                {t(language, 'callControls.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  moderation.remove(member.userId);
                  close();
                }}
                className="call-button-press min-h-11 rounded-full px-4 text-body font-semibold"
                style={{ background: 'var(--ios-error-strong)' }}
                data-call-remove-confirm-do=""
              >
                {t(language, 'callControls.remove.do')}
              </button>
            </div>
          </div>
        </div>,
        layer(),
      ) : null}
    </div>
  );
}
