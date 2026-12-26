import { contentTranslationAction, standingTranslationChoice, type TranslationOfferInput } from '../../utils/translation-offer.js';
import { runVectors } from './harness.js';

runVectors('translation-offer', (input: TranslationOfferInput) => ({
  standing: standingTranslationChoice(input) === null ? null : input.chosen,
  action: contentTranslationAction(input),
}));
