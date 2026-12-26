import { followsTranslationSuiteTap, translationSuiteMark, type TranslationSuiteMember } from '../../utils/translation-suite.js';
import { runVectors } from './harness.js';

type SuiteVector = { readonly members: readonly (TranslationSuiteMember & { readonly isChosen: boolean })[] };

runVectors('translation-suite', ({ members }: SuiteVector) => {
  const mark = translationSuiteMark(members);
  if (mark === null) return { mark, follow: [] };
  const asked = mark.action.action === 'translate' ? mark.action.language : null;
  const reached = mark.about === mark.bearer ? members : members.filter(({ id }) => id === mark.about);
  return { mark, follow: reached.filter((member) => followsTranslationSuiteTap(member, asked)).map(({ id }) => id) };
});
