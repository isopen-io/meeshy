import { useEffect, useState } from 'react';
import { useStore } from 'zustand/react';

import { Glyph } from './glyph';
import { PillAnnouncementBody, useShownPillAnnouncement } from './sync-pill-announcement';
import { TypingPillBody, useTypingPillTarget } from './sync-pill-typing';
import { outboxStore } from '@/lib/send/outbox-store';
import { useOnline } from '@/lib/net/online';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useRoute } from '@/lib/router';
import { nextSyncPillExpiry, resolveSyncPill, syncPillLabel } from '@/lib/view/sync-pill';
import { belowScreenTop } from '@/lib/view/safe-area';
import { syncPillTop } from '@/lib/view/sync-pill-offset';
import { pillAnnouncesOffline } from '@/lib/view/sync-pill-voice';
import { showsCategory, type SyncPillCategory } from '@/lib/view/sync-pill-filter';
import { useSyncPillPreferences } from '@/lib/view/sync-pill-preferences';

/**
 * **LA PASTILLE DE SYNCHRONISATION** (#6080) — miroir `SyncPill` /
 * `ConnectionBanner` (`apps/ios/Meeshy/Features/Main/Components/`).
 *
 * Elle dit CE QUI ATTEND : un envoi en vol, une file bloquée hors couverture,
 * un envoi qui a renoncé. La v3.1 ne le disait nulle part — l'outbox
 * (`lib/send/outbox-store.ts`) existait, peuplée, et n'avait aucune surface :
 * un message parti dans le métro restait invisible jusqu'à ce qu'on rouvre la
 * conversation où il vivait.
 *
 * **LA POSE — c'est la moitié du sujet, et iOS a déjà payé l'erreur.**
 * `ConnectionBanner.conversationTopPadding` porte la leçon en toutes lettres :
 * la pastille était posée à `y = 0`, « sur le chrome, qu'elle recouvrait. Le
 * bandeau masquait le bouton Mode de lecture, constaté à l'écran ». Et la
 * conclusion qui tranche l'arbitrage : « la remontée sous la Dynamic Island et
 * le respect du chrome sont INCOMPATIBLES ici. Il faut choisir, et c'est le
 * chrome qui gagne — un contrôle recouvert est un contrôle qu'on ne peut plus
 * lire, alors qu'une annonce posée 8 pt plus bas reste parfaitement visible. »
 *
 * D'où le calcul MESURÉ et non estimé : le bas du plus haut chrome de
 * l'application (64 px pour l'en-tête de liste, 60 pour celui du fil — relevé
 * au navigateur à 390 × 844), plus l'encoche, plus les 8 px d'air qu'iOS pose
 * entre les deux. Quatre écrans portent une SECONDE bande sous cet en-tête et
 * feraient tomber la pastille en plein milieu (#6401, #6387) : `syncPillTop()`
 * (`lib/view/sync-pill-offset.ts`) la descend sous cette bande sur ces
 * quatre-là, au lieu d'une cote unique pour tous les écrans.
 *
 * **Elle vit dans la COQUILLE**, comme `RootChromeLayer` côté iOS : au-dessus
 * de tous les écrans, hors de chacun. C'est la seule exception à la minceur
 * revendiquée de `Shell` — et elle est justifiée par la même raison qui la
 * fonde : iOS n'a pas de barre commune, mais il a bien UNE couche de chrome
 * flottant au-dessus de tout.
 *
 * `pointer-events-none` : elle ANNONCE, elle ne prend aucun geste — le renvoi
 * d'un échec se fait dans le fil, sur la bulle, là où l'on voit ce qu'on
 * renvoie (iOS y attache un `onTap`, porte que la v3.1 n'a pas encore ; issue
 * compagnon plutôt qu'un contrôle qui ne mène nulle part, loi 4).
 *
 * **Ce n'est pas du verre** (#6124) : ses trois fonds sont PLEINS (erreur,
 * avertissement, carte) — le flou d'arrière-plan qu'elle portait ne floutait
 * rien de visible. Il est retiré plutôt que migré : la pastille dit un état,
 * sa couleur doit rester franche sur n'importe quel contenu.
 */

/** La famille de chaque état de l'outbox : un échec ne se règle jamais muet (#25339). */
const FAMILLE: Readonly<Record<'failed' | 'offline' | 'syncing', SyncPillCategory>> = {
  failed: 'outboxFailure',
  offline: 'network',
  syncing: 'outbox',
};

/** L'encre d'un fond de statut est un jeton PAR SCHÉMA : aucune encre fixe ne tient AA sur les deux rouges ni sur les deux ambres. */
export const SYNC_PILL_TINTS = {
  failed: { fond: 'var(--color-error)', encre: 'var(--color-on-status)', glyphe: 'warningCircle' },
  offline: { fond: 'var(--color-warn)', encre: 'var(--color-on-status)', glyphe: 'warningCircle' },
  syncing: { fond: 'var(--color-ios-card)', encre: 'var(--color-ios-ink-2)', glyphe: 'clock' },
} as const;

export function SyncPill() {
  const preferences = useSyncPillPreferences();
  const online = useOnline();
  const entries = useStore(outboxStore, (s) => s.entries);
  const [now, setNow] = useState(() => Date.now());
  const routeKey = useRoute().key;
  const top = syncPillTop(routeKey);

  /**
   * TOUTES LES CONVERSATIONS, jamais celle qui est ouverte : une pastille
   * globale annonce le travail global. `entries` est indexé par conversation
   * (`outbox-store.ts`) — c'est le seul endroit du web qui l'aplatit.
   */
  const toutes = Object.values(entries).flat();
  const state = resolveSyncPill({ entries: toutes, online, now });

  /**
   * LE RÉVEIL EST ARMÉ SUR LA PÉREMPTION, jamais sur un intervalle : rien ne
   * tourne tant qu'aucune ligne n'a d'échéance (`nextSyncPillExpiry`). Sans
   * lui, une pastille rouge resterait rouge jusqu'au prochain changement de la
   * file — la péremption est une transition que RIEN n'annonce.
   */
  const echeance = nextSyncPillExpiry({ entries: toutes, now });
  useEffect(() => {
    if (echeance === null) return undefined;
    const delai = Math.max(0, echeance - Date.now()) + 50;
    const t = setTimeout(() => setNow(Date.now()), delai);
    return () => clearTimeout(t);
  }, [echeance]);

  /* LES RÉGLAGES (#25339) — chaque état appartient à une famille que l'utilisateur peut couper, sauf l'échec ; et sur
     les routes qui peignent leur PROPRE carte hors ligne, la pastille ne double pas le mot (revue #7083, D-11,
     `sync-pill-voice.ts`). */
  const dit =
    state.kind !== 'hidden'
    && showsCategory(preferences, FAMILLE[state.kind])
    && (state.kind !== 'offline' || pillAnnouncesOffline(routeKey));

  /* L'ORDRE DE PAROLE (#14147, #25339) — une alerte d'un proche passe devant tout ; puis l'envoi échoué et la coupure
     annoncée ; puis les annonces, qui défilent et cèdent ; puis la frappe d'une autre conversation ; l'envoi en cours,
     visible aussi dans le fil, parle en dernier. */
  const urgent = dit && (state.kind === 'failed' || state.kind === 'offline');
  const annonce = useShownPillAnnouncement({ suppressed: urgent, preferences });
  const frappe = useTypingPillTarget(preferences);
  const pose = { top: belowScreenTop(top) };
  if (annonce !== null) {
    return (
      <div className="sync-pill pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4" style={pose} role="status" aria-live="polite">
        <PillAnnouncementBody announcement={annonce} />
      </div>
    );
  }
  if (frappe !== null && !urgent) {
    return (
      <div className="sync-pill pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4" style={pose} role="status" aria-live="polite">
        <TypingPillBody target={frappe} />
      </div>
    );
  }

  if (!dit) return null;

  const teinte = SYNC_PILL_TINTS[state.kind];

  return (
    <div
      className="sync-pill pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4"
      style={{ top: belowScreenTop(top) }}
      role="status"
      aria-live="polite"
    >
      <span
        data-sync-pill={state.kind}
        className="flex items-center gap-1.5 rounded-chip px-3 py-1.5 text-check font-semibold shadow-lg"
        style={{ backgroundColor: teinte.fond, color: teinte.encre }}
      >
        <Glyph name={teinte.glyphe} size={11} />
        {syncPillLabel(state, currentInterfaceLanguage())}
      </span>
    </div>
  );
}
