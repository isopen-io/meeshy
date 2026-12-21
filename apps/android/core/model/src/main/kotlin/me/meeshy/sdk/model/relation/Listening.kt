package me.meeshy.sdk.model.relation

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.isoToEpochMillisOrNull

/**
 * L'ÉCOUTE D'UN PROCHE OU D'UN SANG, CÔTÉ LECTEUR ANDROID (#16755, #22466) — la lecture du contrat
 * `packages/shared/types/now-playing.ts` (miroir de `NowPlaying.swift` + `ListeningCenter` iOS). La passerelle a déjà
 * tronqué chaque état au niveau du lecteur : un Proche ne reçoit ni titre ni origine. Ce fichier borne ce qu'il garde
 * comme le serveur le borne, et ne rejuge rien.
 */
public object NowPlayingContract {
    /** `NOW_PLAYING_TITLE_MAX`. */
    public const val TITLE_MAX: Int = 200

    /** `NOW_PLAYING_SOURCE_MAX`. */
    public const val SOURCE_MAX: Int = 60

    /** `NOW_PLAYING_TTL_SECONDS` : un état vit au plus 15 minutes sans nouvel envoi. */
    public const val TTL_MILLIS: Long = 900_000L
}

/** `NOW_PLAYING_CATEGORIES` : ce qu'un Proche voit, la nature de l'activité. Une catégorie inconnue n'est rien. */
public enum class NowPlayingCategory(public val wire: String) {
    MUSIC("music"),
    VIDEO("video"),
    BROWSING("browsing"),
    ;

    public companion object {
        public fun of(wire: String?): NowPlayingCategory? = entries.firstOrNull { it.wire == wire }
    }
}

/** `now-playing:cleared` : l'écoute de cette personne s'arrête chez moi (pause, fin, baisse, blocage, retrait). */
@Serializable
public data class NowPlayingClearedWire(val userId: String = "") {
    public fun served(): ListeningEvent.Cleared? = userId.trim().takeIf { it.isNotEmpty() }?.let { ListeningEvent.Cleared(it) }
}

/**
 * L'écoute d'UNE personne, TELLE QUE SERVIE et bornée : identifiant non vide, catégorie connue, instants lisibles. Un
 * titre trop long ou vide n'existe pas ; une origine sans titre ne se garde jamais.
 */
public data class NowPlayingServed(
    val userId: String,
    val category: NowPlayingCategory,
    val title: String?,
    val source: String?,
    val updatedAtMillis: Long,
    val expiresAtMillis: Long,
) {
    /** La durée de vie servie, bornée par le contrat : une échéance absurde ne garde jamais une écoute affichée. */
    val lifetimeMillis: Long get() = (expiresAtMillis - updatedAtMillis).coerceIn(0L, NowPlayingContract.TTL_MILLIS)
}

/** La lecture d'un `NowPlayingWire` : `null` hors contrat, jamais un état deviné. */
public fun NowPlayingWire.served(): NowPlayingServed? {
    val id = userId.trim().takeIf { it.isNotEmpty() } ?: return null
    val kind = NowPlayingCategory.of(category) ?: return null
    val updated = isoToEpochMillisOrNull(updatedAt) ?: return null
    val expires = isoToEpochMillisOrNull(expiresAt) ?: return null
    val shownTitle = bounded(title, NowPlayingContract.TITLE_MAX)
    val shownSource = if (shownTitle == null) null else bounded(source, NowPlayingContract.SOURCE_MAX)
    return NowPlayingServed(id, kind, shownTitle, shownSource, updated, expires)
}

private fun bounded(value: String?, max: Int): String? =
    value?.trim()?.takeIf { it.isNotEmpty() && it.length <= max }

/** Ce qui arrive du fil, dans l'ordre. */
public sealed interface ListeningEvent {
    public val userId: String

    public data class Changed(val served: NowPlayingServed) : ListeningEvent {
        override val userId: String get() = served.userId
    }

    public data class Cleared(override val userId: String) : ListeningEvent
}

/** Ce qu'écoute une personne, CHEZ MOI : tel que servi, et jusqu'à quand au plus (horloge de l'appareil). */
public data class ListeningEntry(
    val category: NowPlayingCategory,
    val title: String?,
    val source: String?,
    val updatedAtMillis: Long,
    val deadlineMillis: Long,
) {
    public fun isLiveAt(nowMillis: Long): Boolean = nowMillis < deadlineMillis
}

/**
 * Les écoutes qu'on me sert, par personne — la réduction PURE du magasin (patron de `BloodDistanceRoster`). Valeur
 * immuable : le magasin la remplace.
 *
 * - `now-playing:changed` REMPLACE l'état gardé d'une personne ; un état plus ancien que celui gardé n'écrase rien ;
 * - `now-playing:cleared` l'efface ;
 * - l'échéance se compte à l'horloge de l'APPAREIL depuis la réception (une horloge décalée ne la prolonge pas), jamais
 *   au-delà du TTL du contrat ;
 * - le rattrapage (`GET /relations/now-playing`) fait foi, SAUF pour qui un événement a touché après le départ de la
 *   requête ([mark], [touched]).
 */
public data class ListeningRoster(
    val byUser: Map<String, ListeningEntry> = emptyMap(),
    val mark: Long = 0L,
    val touched: Map<String, Long> = emptyMap(),
) {
    /** L'écoute vivante d'une personne, ou `null` : aucune, ou passée son échéance. */
    public fun entryOf(userId: String?, nowMillis: Long): ListeningEntry? =
        userId?.let(byUser::get)?.takeIf { it.isLiveAt(nowMillis) }

    /** La prochaine échéance tenue : le magasin s'y réveille pour éteindre ce qui a expiré. */
    public val nextDeadline: Long? get() = byUser.values.minOfOrNull { it.deadlineMillis }

    public fun apply(event: ListeningEvent, receivedAtMillis: Long): ListeningRoster = when (event) {
        is ListeningEvent.Changed -> receive(event.served, receivedAtMillis)
        is ListeningEvent.Cleared -> touch(event.userId, byUser - event.userId)
    }

    /** Ce qui a passé son échéance s'éteint, sans événement du serveur. */
    public fun expired(nowMillis: Long): ListeningRoster {
        val live = byUser.filterValues { it.isLiveAt(nowMillis) }
        return if (live.size == byUser.size) this else copy(byUser = live)
    }

    /** Le rattrapage, parti quand le compteur valait [since] : il remplace tout, sauf qui a bougé depuis. */
    public fun reconcile(items: List<NowPlayingServed>, since: Long, receivedAtMillis: Long): ListeningRoster {
        val movedSince = touched.filterValues { it > since }.keys
        val served = items.filterNot { it.userId in movedSince }
            .associate { it.userId to entry(it, receivedAtMillis) }
        val kept = byUser.filterKeys { it in movedSince }
        return copy(byUser = served + kept, touched = touched.filterValues { it > since })
    }

    private fun receive(served: NowPlayingServed, receivedAtMillis: Long): ListeningRoster {
        val kept = byUser[served.userId]
        if (kept != null && served.updatedAtMillis < kept.updatedAtMillis) return this
        return touch(served.userId, byUser + (served.userId to entry(served, receivedAtMillis)))
    }

    private fun entry(served: NowPlayingServed, receivedAtMillis: Long): ListeningEntry = ListeningEntry(
        category = served.category,
        title = served.title,
        source = served.source,
        updatedAtMillis = served.updatedAtMillis,
        deadlineMillis = receivedAtMillis + served.lifetimeMillis,
    )

    private fun touch(userId: String, next: Map<String, ListeningEntry>): ListeningRoster =
        copy(byUser = next, mark = mark + 1, touched = touched + (userId to mark + 1))
}

/**
 * Le texte de l'écoute posé autour de l'avatar (#16755, iso `ListeningBandText` iOS et web `listening-band.ts`) : la
 * CATÉGORIE pour un Proche, « titre · origine » pour un Sang. Ce détail est ce que la passerelle a servi ; un titre
 * absent n'est jamais deviné. Le libellé d'une catégorie et la phrase dite se traduisent côté interface.
 */
public sealed interface ListeningBand {
    public val category: NowPlayingCategory

    /** Un Proche : la catégorie seule (« Écoute de la musique »). */
    public data class Category(override val category: NowPlayingCategory) : ListeningBand

    /** Un Sang à qui le titre est partagé : « titre · origine », ou le titre seul. */
    public data class Detailed(override val category: NowPlayingCategory, val text: String) : ListeningBand

    public companion object {
        /** Le séparateur de « titre · origine ». */
        public const val SEPARATOR: String = " · "

        public fun of(entry: ListeningEntry?): ListeningBand? {
            if (entry == null) return null
            val title = entry.title ?: return Category(entry.category)
            val text = entry.source?.let { "$title$SEPARATOR$it" } ?: title
            return Detailed(entry.category, text)
        }

        /** Le glyphe de la catégorie, décoratif, en tête du texte. */
        public fun glyph(category: NowPlayingCategory): String = when (category) {
            NowPlayingCategory.MUSIC -> "🎵"
            NowPlayingCategory.VIDEO -> "🎬"
            NowPlayingCategory.BROWSING -> "🧭"
        }
    }
}
