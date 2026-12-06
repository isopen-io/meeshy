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
 * **Au lecteur d'écran, UN élément ajustable** « Index alphabétique » : haut et bas (ou gauche et droite) passent
 * d'une lettre pleine à la voisine, Début et Fin aux bords. La zone de toucher fait 44 px de large.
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

  const go = (letter: AlphaLetter | null, feel: boolean): void => {
    if (letter === null) return;
    if (letter !== current && feel) impact('light');
    setCurrent(letter);
    onJump(letter);
  };

  const touch = (event: PointerEvent<HTMLDivElement>): void => {
    const box = rail.current?.getBoundingClientRect();
    if (box === undefined) return;
    const offset = event.clientY - box.top;
    const under = alphaLetterAt(offset, box.height);
    const target = alphaTarget(under, filled);
    setBubble({ letter: under, top: Math.max(0, ALPHA_INDEX_LETTERS.indexOf(under) * (box.height / ALPHA_INDEX_LETTERS.length) - BUBBLE / 2) });
    go(target, true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : null;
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
  const index = current === null ? 0 : ALPHA_INDEX_LETTERS.indexOf(current);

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
        aria-valuetext={spoken(current ?? filled[0] ?? null)}
        className="alpha-index__rail"
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture?.(event.pointerId);
          touch(event);
        }}
        onPointerMove={(event) => {
          if (dragging.current) touch(event);
        }}
        onPointerUp={() => {
          dragging.current = false;
          setBubble(null);
        }}
        onPointerCancel={() => {
          dragging.current = false;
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
