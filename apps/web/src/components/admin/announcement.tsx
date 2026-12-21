import { LiveAnnouncement } from '@/components/live-announcement';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';

/**
 * CE QU'UN GESTE D'ADMINISTRATION A FAIT, DIT À VOIX HAUTE (#6819, repris par le kit en #9463).
 *
 * Une écriture réussie ne change parfois qu'une ligne d'une fiche — un rôle,
 * un interrupteur. Sans annonce, un lecteur d'écran ne signale RIEN : le geste
 * a eu lieu, personne ne l'apprend. `role="status"` + `aria-live="polite"`
 * énonce le résultat sans voler le focus.
 *
 * C'est la pastille du kit (`LiveAnnouncement`, #25402) : elle confirme un geste,
 * donc elle rebondit à l'entrée et part en fondu ; fixée à l'écran, au-dessus de
 * la zone sûre, parce qu'une fiche d'administration défile plus haut que la vue.
 */
const ADMIN_BOTTOM = 'calc(env(safe-area-inset-bottom, 0px) + 6rem)';

export function AdminAnnouncement({ text, tone = 'neutral' }: { readonly text: string; readonly tone?: AnnouncementTone }) {
  return <LiveAnnouncement text={text} tone={tone} marker="admin" bottomOffset={ADMIN_BOTTOM} anchoring="fixed" />;
}
