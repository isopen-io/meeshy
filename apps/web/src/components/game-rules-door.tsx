import { PRESS } from '@/components/game-press';
import { GAME_BRAND } from '@/components/game-surface';
import { rulesLink, rulesSectionValue, type RulesTarget } from '@/lib/game/rules-address';
import { gameText } from '@/lib/view/game-copy';
import { Link } from '@/routes/route-table';

/**
 * « COMMENT ÇA MARCHE » (#18422, #18426) — la porte d'une vue du Jeu vers SA place
 * dans le carnet des règles. Une vue montre l'instant ; son explication se lit
 * dans le carnet, ouvert à la section, à la règle ou au concept qu'elle désigne.
 *
 * UN seul composant pour la fiche d'un concept et pour les pages dédiées : même
 * mot, même teinte, même cible de 44 px partout où le Jeu renvoie au carnet.
 */
export function RulesDoor({ target }: { readonly target: RulesTarget }) {
  const link = rulesLink(target);
  return (
    <Link
      to={link.to}
      search={link.search}
      data-rules-door={rulesSectionValue(target)}
      className={`${PRESS} flex items-center self-start rounded-chip text-body font-semibold`}
      style={{ minHeight: 44, color: GAME_BRAND }}
    >
      {gameText('game.door.rules')}
    </Link>
  );
}
