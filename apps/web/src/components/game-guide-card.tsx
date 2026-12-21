import { useId, useState } from "react";

import { GameBird } from "@/components/game";
import { guideActionTarget } from "@/lib/game-guide/action-target";
import { guideBirds, type GuideCard } from "@/lib/game-guide/card";
import { formatCount, gameText } from "@/lib/view/game-copy";
import { layerMotion, useLayerLeave } from "@/lib/view/layer-presence";

import { MeeshyButton } from "./kit/meeshy-button";
import { PRESS } from "./game-press";
import { GAME_BRAND, GAME_INK, GAME_INK_2, GameCard } from "./game-surface";

/**
 * LA CARTE DU GUIDE (#9379) — Mee et Meo parlent dans une carte du jeu, à côté
 * du texte, SANS bulle de conversation (conception, partie IV : « plus aucune
 * bulle »). Chaque intervention suit la même structure : ce qui vient d'arriver
 * → ce que ça veut dire → l'étape d'après → un bouton qui y mène.
 *
 *  - la première fois la carte est COMPLÈTE, ensuite elle tient en UNE ligne ;
 *    « ? » rouvre toujours la version complète ;
 *  - c'est la LOI qui décide du moment, du locuteur et de la présentation
 *    (`chooseGuideMoment`) : la carte reçoit un `GuideCard`, elle ne décide rien ;
 *  - lecteur d'écran : une région nommée lue en entier, les dessins sont
 *    décoratifs ; ce n'est pas un dialogue, elle ne vole pas le focus ;
 *  - les boutons font 44 points, et la carte ne contient rien d'autre qu'un
 *    texte et des gestes : « Plus tard » (ou « Passer » pendant l'intégration)
 *    écarte la carte, « Passer l'intégration » écarte toutes les étapes.
 */

export type GameGuideCardProps = {
  readonly card: GuideCard;
  /** Le bouton qui mène à l'étape d'après. */
  readonly onAction: (card: GuideCard) => void;
  readonly onDismiss: (card: GuideCard) => void;
  /** Pendant l'intégration seulement : écarter toutes les étapes restantes. */
  readonly onSkipAll?: () => void;
  /** Pour les moments qui se photographient : ouvrir l'offre photo. */
  readonly onPhoto?: () => void;
};

const speakerName = (speaker: GuideCard["speaker"]): string =>
  gameText(
    speaker === "mee"
      ? "game.guide.speaker.mee"
      : speaker === "meo"
        ? "game.guide.speaker.meo"
        : "game.guide.speaker.duo",
  );

const BUTTON_STYLE = { minHeight: 44 } as const;

export function GameGuideCard({
  card,
  onAction,
  onDismiss,
  onSkipAll,
  onPhoto,
}: GameGuideCardProps) {
  const titleId = useId();
  const [reopened, setReopened] = useState(false);
  const expanded = card.presentation === "full" || reopened;
  const birds = guideBirds(card.speaker, card.mood);
  const isStep = card.step !== undefined;
  const offersPhoto =
    card.photo &&
    onPhoto !== undefined &&
    guideActionTarget(card.action).kind !== "photo";
  const exit = useLayerLeave();

  return (
    <div data-game-guide-layer="" {...layerMotion(exit.leaving)}>
      <GameCard id="game-guide" labelledBy={titleId} tint={GAME_BRAND}>
        <div data-game-guide={card.key} className="flex flex-col gap-2">
          <div className="flex items-end gap-1">
            {birds.mee === undefined ? null : (
              <GameBird
                bird={birds.mee}
                size={card.speaker === "duo" ? 56 : 72}
              />
            )}
            <div className="min-w-0 flex-1 pb-1">
              <h2
                id={titleId}
                className="text-check font-semibold uppercase tracking-wide"
                style={{ color: GAME_INK_2 }}
              >
                {speakerName(card.speaker)}
                {card.step === undefined
                  ? ""
                  : ` · ${gameText("game.guide.step_of", { index: formatCount(card.step.index), total: formatCount(card.step.total) })}`}
              </h2>
              <p className="text-body font-bold" style={{ color: GAME_INK }}>
                {expanded ? card.copy.what : card.copy.short}
              </p>
            </div>
            {birds.meo === undefined ? null : (
              <GameBird
                bird={birds.meo}
                size={card.speaker === "duo" ? 56 : 72}
                flip
              />
            )}
            {card.presentation === "short" && !reopened ? (
              <button
                type="button"
                data-game-guide-help=""
                aria-expanded={false}
                aria-label={gameText("game.guide.more")}
                onClick={() => setReopened(true)}
                className={`${PRESS} grid shrink-0 place-items-center rounded-chip px-3 text-body font-bold`}
                style={{
                  ...BUTTON_STYLE,
                  minWidth: 44,
                  color: GAME_BRAND,
                  backgroundColor:
                    "color-mix(in srgb, var(--color-ios-brand) 12%, transparent)",
                }}
              >
                ?
              </button>
            ) : null}
          </div>

          {expanded ? (
            <div
              className="flex flex-col gap-2"
              {...(reopened ? { "data-game-mission-arrival": "" } : {})}
            >
              <p className="text-body" style={{ color: GAME_INK }}>
                {card.copy.means}
              </p>
              <p
                className="text-body font-semibold"
                style={{ color: GAME_INK }}
              >
                {card.copy.next}
              </p>
            </div>
          ) : null}
          {card.presentation === "short" && reopened ? (
            <button
              type="button"
              data-game-guide-help=""
              aria-expanded
              aria-label={gameText("game.guide.collapse_a11y")}
              onClick={() => setReopened(false)}
              className={`${PRESS} self-start rounded-chip px-3 text-check font-semibold`}
              style={{ ...BUTTON_STYLE, color: GAME_BRAND }}
            >
              {gameText("game.guide.collapse")}
            </button>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <MeeshyButton
              kind="primary"
              size={44}
              title={card.copy.action}
              onPress={() => onAction(card)}
              data={{ "data-game-guide-action": "" }}
            />
            {offersPhoto ? (
              <button
                type="button"
                data-game-guide-photo=""
                onClick={onPhoto}
                className={`${PRESS} rounded-chip px-3 text-body font-semibold`}
                style={{
                  ...BUTTON_STYLE,
                  color: GAME_BRAND,
                  backgroundColor:
                    "color-mix(in srgb, var(--color-ios-brand) 12%, transparent)",
                }}
              >
                {gameText("game.guide.photo")}
              </button>
            ) : null}
            <button
              type="button"
              data-game-guide-dismiss=""
              onClick={() => exit.leave(() => onDismiss(card))}
              className={`${PRESS} rounded-chip px-3 text-body font-semibold`}
              style={{ ...BUTTON_STYLE, color: GAME_INK_2 }}
            >
              {isStep
                ? gameText("game.guide.skip")
                : gameText("game.guide.dismiss")}
            </button>
            {isStep && onSkipAll !== undefined ? (
              <button
                type="button"
                data-game-guide-skip-all=""
                onClick={onSkipAll}
                className={`${PRESS} rounded-chip px-3 text-check font-semibold`}
                style={{ ...BUTTON_STYLE, color: GAME_INK_2 }}
              >
                {gameText("game.guide.skip_all")}
              </button>
            ) : null}
          </div>
        </div>
      </GameCard>
    </div>
  );
}
