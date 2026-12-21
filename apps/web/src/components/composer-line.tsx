import { useEffect, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';

import { SEND_SLOT_HOLD_MS, aboveAddOf, type LinePlacement } from '@/lib/send/composer-one-line';
import { COMPOSER_REST_FIELD_SHARE } from '@/lib/send/composer-rest';
import { photoDoor } from '@/lib/send/composer-voice-band';
import type { CharacterCounter } from '@/lib/send/compose-protection';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ReduceSwipeHandlers } from '@/lib/view/reduce-swipe';
import { useSendScalePress } from '@/lib/view/use-send-scale-press';

import { ComposerHoldDoor } from './composer-hold-door';
import { Glyph, GlyphSvg } from './glyph';
import { COMPOSER_LINE_GLYPHS } from './glyphs-composer-line';
import { MeeshyBadge, MeeshyBadgeAnchor } from './kit/meeshy-badge';
import { MeeshyGlassButton } from './kit/meeshy-glass-button';
import { MeeshyGlass } from './kit/meeshy-glass-tone';
import { ComposerFoldButton } from './thread-composer-fold';

export type ComposerLineRight = 'send' | 'sticker' | 'none';

export type ComposerLineProps = {
  readonly language: InterfaceLanguage;
  readonly placement: LinePlacement;
  /** La barre est au repos (`composerAtRest`) : le champ compact au centre, les portes rondes flottent autour (#25394). */
  readonly atRest: boolean;
  readonly focused: boolean;
  readonly recording: boolean;
  readonly plus: {
    readonly label: string;
    readonly open: boolean;
    readonly count: number;
    readonly onPress: () => void;
    readonly onCamera: (() => void) | null;
  };
  readonly reduce: ReduceSwipeHandlers | null;
  readonly wand: ReactNode;
  readonly mic: {
    readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onClick: (event: ReactMouseEvent<HTMLElement>) => void;
    readonly busy: boolean;
  } | null;
  readonly onMention: () => void;
  readonly photo: { readonly onCamera: () => void; readonly onLibrary: () => void };
  readonly languagePill: ReactNode;
  readonly field: ReactNode;
  /** Le focus quitte le CHAMP (texte, pastille, portes) : la pastille de langue y vit, Tab ne doit pas la chasser. */
  readonly onFieldLeave: () => void;
  readonly right: ComposerLineRight;
  /** `step` : le palier de taille choisi par le glissé sur Envoyer (#23153), `null` pour un toucher, un clic ou Entrée. */
  readonly onSend: (step: number | null) => void;
  /** Le glissé sur Envoyer règle la taille du texte (#23153) : `scales` faux, il ne règle rien ; `onPreview` suit le doigt. */
  readonly sendScale: { readonly scales: boolean; readonly onPreview: (step: number) => void };
  readonly sticker: { readonly onTap: () => void; readonly onHold: () => void };
  readonly sendSlotRef: RefObject<HTMLDivElement | null>;
  readonly animateSlot: boolean;
  readonly counter: CharacterCounter | null;
  /** La rangée se MESURE : sa largeur de contenu dit à la loi si les portes du repos tiennent (#24670). */
  readonly rowRef: (node: Element | null) => void;
};

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

function MentionDoor({ language, onMention }: { readonly language: InterfaceLanguage; readonly onMention: () => void }) {
  return (
    <ComposerHoldDoor label={translate(language, 'composer.line.mention')} onTap={onMention} data={{ 'data-composer-door': 'mention', 'data-composer-mention': '' }}>
      <GlyphSvg glyph={COMPOSER_LINE_GLYPHS.at} size={20} />
    </ComposerHoldDoor>
  );
}

function PlusDoor({ language, plus, recording, reduce }: Pick<ComposerLineProps, 'language' | 'plus' | 'recording' | 'reduce'>) {
  const turned = plus.open;
  return (
    <span className="shrink-0" {...reduceHandle(reduce)} {...(reduce === null ? {} : { style: { touchAction: 'none' } })}>
      <MeeshyBadgeAnchor
        badgeSize={18}
        badge={
          plus.count === 0 ? null : (
            <span aria-hidden data-composer-plus-count={plus.count}>
              <MeeshyBadge content={{ count: plus.count }} surface="solid" kind="accent" size={18} />
            </span>
          )
        }
      >
        <MeeshyGlassButton
          size={44}
          tone="theme"
          tint="card"
          glyphTint="var(--composer-icon)"
          haptic="light"
          kind="normal"
          activation={{ expanded: plus.open }}
          label={plus.label}
          onPress={plus.onPress}
          {...(recording || plus.onCamera === null ? {} : { onLongPress: plus.onCamera, longPressLabel: translate(language, 'composer.line.plus.hold') })}
          glyph={
            <span
              data-composer-attach-glyph
              {...(turned ? { 'data-open': '' } : {})}
              className="grid place-items-center transition-transform duration-[var(--motion-morph-duration)] ease-[var(--motion-morph)] motion-reduce:transition-none"
              style={{ transform: turned ? 'rotate(45deg)' : 'none' }}
            >
              <Glyph name="plus" size={20} />
            </span>
          }
        />
      </MeeshyBadgeAnchor>
    </span>
  );
}

/** Le glissé vers le bas ne part que de (+) — jamais du texte, ni d'Envoyer, ni du sticker (§ D1, retour porteur #24546). */
const reduceHandle = (reduce: ReduceSwipeHandlers | null) => (reduce === null ? {} : { ...reduce, 'data-composer-reduce': '' });

/**
 * Après un envoi, le logement d'Envoyer garde sa place, VIDE, le temps d'un double clic (#7985) : sans lui, la porte de
 * fin du champ (langue ou caméra) glissait sous le pointeur, et le second clic l'ouvrait.
 */
function useSendSlotHold(): { readonly held: boolean; readonly hold: () => void } {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!held) return;
    const timer = setTimeout(() => setHeld(false), SEND_SLOT_HOLD_MS);
    return () => clearTimeout(timer);
  }, [held]);
  return { held, hold: () => setHeld(true) };
}

function RightSlot({
  language,
  right,
  onSend,
  sendScale,
  sticker,
  sendSlotRef,
  animateSlot,
  counter,
}: Pick<ComposerLineProps, 'language' | 'right' | 'onSend' | 'sendScale' | 'sticker' | 'sendSlotRef' | 'animateSlot' | 'counter'>) {
  const slot = useSendSlotHold();
  /* LE GESTE D'ENVOYER (#23153, iOS `ComposerSendButton`) : toucher envoie ; appui bref puis glissé vertical règle la
     taille, prévisualisée dans le champ, et lâcher envoie. Le glissé ne réduit pas la barre : il ne part que de (+). */
  const press = useSendScalePress({
    scales: sendScale.scales,
    hint: translate(language, 'composer.line.send.scale'),
    onPreview: sendScale.onPreview,
    onSend: (step) => {
      slot.hold();
      onSend(step);
    },
  });
  return (
    <div className="flex shrink-0 flex-col items-center justify-end">
      {counter ? (
        <span data-composer-counter className="pb-1 text-caption tabular-nums" style={{ color: counter.overflow ? 'var(--color-error)' : 'var(--color-ios-ink-2)' }}>
          {counter.text}
        </span>
      ) : null}
      <div
        ref={sendSlotRef}
        data-composer-send-slot
        className="flex items-end justify-end"
        style={{ width: right === 'none' && !slot.held ? 0 : 44, height: 44 }}
      >
        {right === 'send' ? (
          <button
            type="button"
            data-composer-send=""
            {...press.handlers}
            className={`send-accent-fill grid size-11 place-items-center rounded-chip transition-transform active:scale-[0.96] motion-reduce:transition-none${animateSlot ? ' composer-slot-in' : ''}`}
            style={{ background: 'var(--send-accent-fill)', touchAction: 'none' }}
            aria-label={translate(language, 'composer.send')}
            {...press.aria}
          >
            <Glyph name="arrowUp" size={20} className="text-ios-on-brand" />
          </button>
        ) : right === 'sticker' ? (
          <ComposerHoldDoor
            label={translate(language, 'composer.line.sticker')}
            holdHint={translate(language, 'composer.line.sticker.hold')}
            onTap={sticker.onTap}
            onHold={sticker.onHold}
            data={{ 'data-composer-sticker': '' }}
          >
            <GlyphSvg glyph={COMPOSER_LINE_GLYPHS.sticker} size={22} />
          </ComposerHoldDoor>
        ) : null}
      </div>
    </div>
  );
}

/** Une porte ronde de verre posée À CÔTÉ du champ (#25394, iOS `ComposerFieldSideDoors`). */
const BESIDE_DOOR = 'grid size-11 shrink-0 place-items-center rounded-full';

/**
 * LA CAMÉRA ET LE MICRO SORTENT DU CHAMP (#25394, iOS #25386) : deux portes rondes posées à côté de la capsule, hors
 * d'elle, au repos comme au focus. La caméra ouvre la caméra au toucher et la photothèque à l'appui long ; pendant une
 * prise, elle devient la photothèque (I5). Le pointeur posé ne retire pas le focus au champ : la barre ne se replie pas
 * sous le doigt.
 */
function BesideDoors({ language, placement, recording, mic, photo }: Pick<ComposerLineProps, 'language' | 'placement' | 'recording' | 'mic' | 'photo'>) {
  const showsMic = placement.mic && mic !== null;
  if (!placement.camera && !showsMic) return null;
  return (
    <div data-composer-beside="" className="flex shrink-0 items-end gap-2" onPointerDown={keepFocus} onMouseDown={keepFocus}>
      {placement.camera ? (
        <MeeshyGlass as="span" interactive data-composer-beside-door="" className={BESIDE_DOOR}>
          {photoDoor(recording) === 'library' ? (
            <ComposerHoldDoor label={translate(language, 'composer.line.library')} onTap={photo.onLibrary} data={{ 'data-composer-door': 'photo', 'data-composer-photo': '' }}>
              <Glyph name="image" size={20} />
            </ComposerHoldDoor>
          ) : (
            <ComposerHoldDoor
              label={translate(language, 'composer.line.photo')}
              holdHint={translate(language, 'composer.line.photo.hold')}
              onTap={photo.onCamera}
              onHold={photo.onLibrary}
              data={{ 'data-composer-door': 'photo', 'data-composer-photo': '' }}
            >
              <GlyphSvg glyph={COMPOSER_LINE_GLYPHS.camera} size={20} />
            </ComposerHoldDoor>
          )}
        </MeeshyGlass>
      ) : null}
      {showsMic ? (
        <MeeshyGlass as="span" interactive data-composer-beside-door="" className={BESIDE_DOOR}>
          <button
            type="button"
            data-composer-door="mic"
            data-composer-mic=""
            onPointerDown={mic.onPointerDown}
            onClick={mic.onClick}
            aria-busy={mic.busy}
            aria-label={translate(language, 'composer.attach.voice.action')}
            aria-description={translate(language, 'composer.line.mic.hold')}
            className="grid size-11 shrink-0 place-items-center rounded-full active:opacity-70"
            style={{ color: 'var(--composer-icon)', touchAction: 'none' }}
          >
            <Glyph name="microphone" size={18} {...(mic.busy ? { className: 'animate-pulse' } : {})} />
          </button>
        </MeeshyGlass>
      ) : null}
    </div>
  );
}

/**
 * LA LIGNE (#24424, planche `docs/product/barre-de-saisie-une-ligne/README.md` § A, iOS `UniversalComposerBar+OneLine`) —
 * `(+)` puis le champ : la baguette avant le texte, @ (et la langue au focus) après, puis la caméra et le micro À CÔTÉ
 * du champ (#25394) — aucune porte emoji
 * (iOS #24592) : le sticker de droite ouvre la rangée d'emojis. Ce composant ne
 * DÉCIDE rien : `linePlacement` dit où va chaque porte, le composeur dit ce qu'elle fait.
 *
 * Ce qui quitte le champ quand le texte s'allonge monte AU-DESSUS du (+), dans l'ordre @ puis baguette (§ B) : la main
 * le retrouve à la même verticale.
 */
export function ComposerLine(props: ComposerLineProps) {
  const { language, placement, recording, focused, atRest } = props;
  const above = aboveAddOf(placement);
  return (
    <div
      ref={props.rowRef}
      data-composer-line=""
      data-at-rest={atRest ? 'true' : 'false'}
      className={`flex items-end gap-2 px-3 py-2.5${atRest ? ' justify-center' : ''}`}
    >
      <div className="flex shrink-0 flex-col items-center gap-1">
        {above.length === 0 ? null : (
          <div data-composer-above-add="" className="flex flex-col items-center">
            {above.map((door) => (door === 'mention' ? <MentionDoor key={door} language={language} onMention={props.onMention} /> : <span key={door}>{props.wand}</span>))}
          </div>
        )}
        <PlusDoor language={language} plus={props.plus} recording={recording} reduce={props.reduce} />
      </div>

      <div
        data-composer-field=""
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (!(next instanceof Node && event.currentTarget.contains(next))) props.onFieldLeave();
        }}
        className="field-box composer-capsule flex min-w-0 items-end"
        style={{
          flex: atRest ? `0 1 ${COMPOSER_REST_FIELD_SHARE * 100}%` : '1 1 0%',
          minHeight: 44,
          borderRadius: 22,
          backgroundColor: 'color-mix(in srgb, var(--accent) 6%, transparent)',
          borderWidth: 1.5,
          borderStyle: 'solid',
          borderColor: `color-mix(in srgb, var(--accent) ${focused ? 50 : 20}%, transparent)`,
        }}
      >
        {placement.wand === 'field' ? props.wand : null}
        {props.field}
        {placement.mention === 'field' ? <MentionDoor language={language} onMention={props.onMention} /> : null}
        {placement.fieldEnd === 'language' ? (
          <span className="shrink-0 self-end" onPointerDown={keepFocus} onMouseDown={keepFocus}>
            {props.languagePill}
          </span>
        ) : null}
      </div>

      <BesideDoors language={language} placement={placement} recording={recording} mic={props.mic} photo={props.photo} />

      <RightSlot
        language={language}
        right={props.right}
        onSend={props.onSend}
        sendScale={props.sendScale}
        sticker={props.sticker}
        sendSlotRef={props.sendSlotRef}
        animateSlot={props.animateSlot}
        counter={props.counter}
      />
      <ComposerFoldButton composing={focused || recording} />
    </div>
  );
}
