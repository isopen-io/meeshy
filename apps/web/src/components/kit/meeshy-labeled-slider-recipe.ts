import { MEESHY_LABELED_SLIDER_MEASURE } from './meeshy-labeled-slider-rule';

export type MeeshyLabeledSliderTone = 'media' | 'theme';

export type MeeshyLabeledSliderRecipe = {
  readonly thumbScale: number;
  readonly haloOpacity: number;
  readonly contentOpacity: number;
  readonly valueOpacity: number;
  readonly hitHeight: number;
};

export const labeledSliderRecipe = ({
  isEnabled,
  isPressed,
  isHovered,
  isOffNeutral,
  reduceMotion,
}: {
  readonly isEnabled: boolean;
  readonly isPressed: boolean;
  readonly isHovered: boolean;
  readonly isOffNeutral: boolean;
  readonly reduceMotion: boolean;
}): MeeshyLabeledSliderRecipe => {
  const held = isPressed && isEnabled;
  const hovered = isHovered && isEnabled && !held;
  return {
    thumbScale: held && !reduceMotion ? MEESHY_LABELED_SLIDER_MEASURE.pressedScale : 1,
    haloOpacity: held ? MEESHY_LABELED_SLIDER_MEASURE.pressedHaloOpacity : hovered ? MEESHY_LABELED_SLIDER_MEASURE.hoveredHaloOpacity : 0,
    contentOpacity: isEnabled ? 1 : MEESHY_LABELED_SLIDER_MEASURE.disabledOpacity,
    valueOpacity: isOffNeutral ? 1 : MEESHY_LABELED_SLIDER_MEASURE.restValueOpacity,
    hitHeight: MEESHY_LABELED_SLIDER_MEASURE.tapTarget,
  };
};
