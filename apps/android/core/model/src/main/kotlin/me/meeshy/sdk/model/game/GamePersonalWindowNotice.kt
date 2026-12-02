package me.meeshy.sdk.model.game

/**
 * « POUR TOI » SE VOIT (#21268) — miroir de `apps/web/src/lib/game/personal-outside-window.ts` :
 *
 *   · **sa plage** (« De 17:00 à 20:00 ») se dit tant que la mission n'est pas faite, lue sur `startsAt` / `endsAt`
 *     servis, jamais recalculée ;
 *   · **le geste perdu** : quand la passerelle dit qu'un geste est arrivé HORS de la plage (`game:missions-updated`
 *     `personalOutsideWindow`), la carte le dit [NOTICE_MILLIS] — avant comme après la plage, jamais pendant, jamais
 *     une fois la mission faite.
 *
 * Aucune horloge ici : l'hôte passe `nowMillis`.
 */
public object GamePersonalWindowNotice {

    /** Combien de temps la carte garde l'avis « hors plage » après le geste. */
    public const val NOTICE_MILLIS: Long = 60_000L

    public fun windowShown(window: MissionWindow, completed: Boolean): Boolean =
        !completed && window.startMillis != null && window.endMillis != null

    public fun outsideShown(atMillis: Long?, phase: MissionPhase?, nowMillis: Long): Boolean {
        if (atMillis == null) return false
        if (phase !is MissionPhase.Upcoming && phase != MissionPhase.Missed) return false
        return remainingMillis(atMillis, nowMillis) > 0
    }

    /** Ce qu'il reste à montrer de l'avis, 0 quand il n'y en a pas. */
    public fun remainingMillis(atMillis: Long?, nowMillis: Long): Long =
        if (atMillis == null) 0 else (atMillis + NOTICE_MILLIS - nowMillis).coerceAtLeast(0)
}
