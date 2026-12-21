import { ProgressionRow, RowEmblem } from '@/components/progression-concept';
import { ROW_GLYPH } from '@/lib/game/progression-nav';
import { rulesLink, rulesSectionValue, type RulesTarget } from '@/lib/game/rules-address';
import { gameText } from '@/lib/view/game-copy';

/**
 * « COMMENT ÇA MARCHE » (#18422, #18426) — la porte d'une vue du Jeu vers SA place
 * dans le carnet des règles. Une vue montre l'instant ; son explication se lit
 * dans le carnet, ouvert à la section, à la règle ou au concept qu'elle désigne.
 *
 * UN seul composant pour la première page, la fiche d'un concept et les pages
 * dédiées : la même rangée (pictogramme, nom, chevron, 44 px) partout où le Jeu
 * renvoie au carnet, comme iOS (`GameRulesDoor`).
 */
export function RulesDoor({ target }: { readonly target?: RulesTarget }) {
  const link = target === undefined ? null : rulesLink(target);
  return (
    <ProgressionRow
      target={link === null ? { to: 'progressionRegles' } : { to: link.to, search: link.search }}
      marker="regles"
      emblem={<RowEmblem glyph={ROW_GLYPH.progressionRegles} />}
      name={gameText('game.door.rules')}
      data={{ 'data-rules-door': target === undefined ? '' : rulesSectionValue(target) }}
    />
  );
}
