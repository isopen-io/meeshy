import '@/styles/friend-row.css';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { ALPHA_INDEX_LETTERS, ALPHA_INDEX_OTHERS, alphaLetterAt, alphaStep, alphaTarget, type AlphaLetter } from '@/lib/discover/alpha-index';
import { impact } from '@/lib/view/haptics';

/**
 * **LE RAIL A…Z PUIS #** (#22495, C1–C5, iso l'index de la liste de contacts iOS) — collé à droite de la liste
 * groupée, il la suit au défilement (`sticky`). Une lettre sans entrée reste touchable, en indigo-300 : elle mène à la
 * suivante qui en a (`alphaTarget`). Glisser le doigt défile, une grande bulle indigo montre la lettre, et chaque
 * changement de lettre donne un retour haptique léger.
 *
 * **Au lecteur d'écran, UN élément ajustable** « Index alphabétique » : son INCRÉMENT mène à la lettre pleine suivante,
 * son DÉCRÉMENT à la précédente, comme l'élément ajustable d'iOS (C5). Sur un curseur vertical, VoiceOver (WebKit) et
 * TalkBack (Chromium) envoient l'incrément comme une flèche HAUT et le décrément comme une flèche BAS : flèche haut ou
 * droite = lettre suivante, flèche bas ou gauche = précédente, et `aria-valuenow` grandit de A vers #. Début et Fin
 * vont aux bords. La zone de toucher fait 44 px de large.
 *
 * Au glisser, l'hôte n'est appelé que quand la lettre visée CHANGE : le doigt qui bouge sur une même lettre ne relance
 * pas le défilement à chaque événement.
 *
 * Les règles sont pures (`lib/discover/alpha-index.ts`) ; l'hôte ne reçoit que la lettre où aller.
 */

export const ALPHA_INDEX_RAIL_WIDTH = 44;
const LETTER_HEIGHT = 14;
const BUBBLE = 64;

export function AlphaIndexRail({
  filled,
  label,
  othersLabel,
  onJump,
}: {
  readonly filled: readonly AlphaLetter[];
  readonly label: string;
  readonly othersLabel: string;
  readonly onJump: (letter: AlphaLetter) => void;
}) {
  const rail = useRef<HTMLDivElement | null>(null);
  const [current, setCurrent] = useState<AlphaLetter | null>(null);
  const [bubble, setBubble] = useState<{ readonly letter: AlphaLetter; readonly top: number } | null>(null);
  const dragging = useRef(false);
  /** La lettre où le glisser en cours a mené l'hôte ; `null` hors glisser. */
  const dragTarget = useRef<AlphaLetter | null>(null);

  const go = (letter: AlphaLetter | null, feel: boolean): void => {
    if (letter === null) return;
    if (letter !== current && feel) impact('light');
    setCurrent(letter);
    onJump(letter);
  };

  const touch = (event: PointerEvent<HTMLDivElement>, start: boolean): void => {
    const box = rail.current?.getBoundingClientRect();
    if (box === undefined) return;
    const offset = event.clientY - box.top;
    const under = alphaLetterAt(offset, box.height);
    const target = alphaTarget(under, filled);
    const top = Math.max(0, ALPHA_INDEX_LETTERS.indexOf(under) * (box.height / ALPHA_INDEX_LETTERS.length) - BUBBLE / 2);
    setBubble((shown) => (shown !== null && shown.letter === under && shown.top === top ? shown : { letter: under, top }));
    if (!start && target === dragTarget.current) return;
    dragTarget.current = target;
    go(target, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowDown' || event.key === 'ArrowLeft' ? -1 : null;
    if (step !== null) {
      event.preventDefault();
      go(alphaStep(current, filled, step), false);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      go((event.key === 'Home' ? filled[0] : filled.at(-1)) ?? null, false);
    }
  };

  const spoken = (letter: AlphaLetter | null): string => (letter === null ? label : letter === ALPHA_INDEX_OTHERS ? othersLabel : letter);
  const shownLetter = current ?? filled[0] ?? null;
  const index = shownLetter === null ? 0 : ALPHA_INDEX_LETTERS.indexOf(shownLetter);

  return (
    <div className="alpha-index" data-alpha-index="" style={{ width: ALPHA_INDEX_RAIL_WIDTH }}>
      <div
        ref={rail}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={ALPHA_INDEX_LETTERS.length - 1}
        aria-valuenow={index}
        aria-valuetext={spoken(shownLetter)}
        className="alpha-index__rail"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          touch(event, true);
        }}
        onPointerMove={(event) => {
          if (dragging.current) touch(event, false);
        }}
        onPointerUp={() => {
          dragging.current = false;
          dragTarget.current = null;
          setBubble(null);
        }}
        onPointerCancel={() => {
          dragging.current = false;
          dragTarget.current = null;
          setBubble(null);
        }}
      >
        {ALPHA_INDEX_LETTERS.map((letter) => (
          <span key={letter} aria-hidden="true" className="alpha-index__letter" data-alpha-index-letter={letter} {...(filled.includes(letter) ? {} : { 'data-empty': '' })} style={{ height: LETTER_HEIGHT }}>
            {letter}
          </span>
        ))}
      </div>
      {bubble === null ? null : (
        <span className="alpha-index__bubble" data-alpha-index-bubble={bubble.letter} aria-hidden="true" style={{ top: bubble.top, width: BUBBLE, height: BUBBLE }}>
          {bubble.letter}
        </span>
      )}
    </div>
  );
}
