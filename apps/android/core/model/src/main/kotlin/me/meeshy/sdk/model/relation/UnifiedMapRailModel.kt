package me.meeshy.sdk.model.relation

import kotlinx.serialization.Serializable
import me.meeshy.sdk.model.ServedProfileDecorItem

/** Une entrée du rail : moi, une personne localisée, ou quelqu'un dont le partage vient de finir. */
public data class UnifiedMapRailEntry(val id: String, val kind: Kind, val isSelected: Boolean) {
    public enum class Kind { ME, PERSON, ENDED }
}

/** Le rail replié en poignée (vue P1) : le premier avatar et le nombre des autres. */
public data class UnifiedMapRailHandle(val leadId: String?, val others: Int)

/**
 * LE RAIL, INDEX DES PERSONNES (#22646), iso `UnifiedMapRailModel` (iOS, vue A1) : moi, puis les personnes dans l'ordre de
 * [UnifiedMapRail.located], puis, estompés, ceux dont le partage vient de finir. Un partage fini n'a pas de fiche : il ne se
 * choisit pas, il se redemande.
 */
public object UnifiedMapRailModel {
    public const val ME_ID: String = "unifiedMap.rail.me"

    public fun entries(rail: List<String>, ended: List<String>, selected: String?): List<UnifiedMapRailEntry> {
        val people = rail.map { UnifiedMapRailEntry(it, UnifiedMapRailEntry.Kind.PERSON, isSelected = it == selected) }
        val finished = ended.filterNot { it in rail }.map { UnifiedMapRailEntry(it, UnifiedMapRailEntry.Kind.ENDED, isSelected = false) }
        return listOf(UnifiedMapRailEntry(ME_ID, UnifiedMapRailEntry.Kind.ME, isSelected = false)) + people + finished
    }

    public fun handle(rail: List<String>): UnifiedMapRailHandle = UnifiedMapRailHandle(leadId = rail.firstOrNull(), others = maxOf(0, rail.size - 1))
}

/**
 * LES PARTAGES QUI VIENNENT DE FINIR (#22646), iso `SharedLocationEndings` (SDK iOS) : ce qui était servi et ne l'est plus
 * finit à `now`, avec le cercle qu'il avait ; ce qui revient sort ; ce qui a vieilli au-delà d'un partage (8 h) s'oublie.
 * Jamais une position : seulement qui, de quel cercle, depuis quand.
 */
public data class SharedLocationEndings(
    val endedAtMillis: Map<String, Long> = emptyMap(),
    val circles: Map<String, SharedLocationCircle> = emptyMap(),
) {
    public fun advancing(
        previous: Map<String, SharedLocationEntry>,
        current: Map<String, SharedLocationEntry>,
        nowMillis: Long,
    ): SharedLocationEndings {
        val gone = previous.keys.filterNot { it in current }
        val kept = endedAtMillis.filter { (id, at) -> id !in current && nowMillis - at < SharedLocationContract.MAX_LIFETIME_MS }
        val ended = kept + gone.associateWith { nowMillis }
        val keptCircles = circles + gone.mapNotNull { id -> previous[id]?.circle?.let { id to it } }
        return SharedLocationEndings(endedAtMillis = ended, circles = keptCircles.filterKeys { it in ended })
    }

    /** Du plus récent au plus ancien, l'identifiant départageant. */
    public val ordered: List<String>
        get() = endedAtMillis.entries.sortedWith(compareByDescending<Map.Entry<String, Long>> { it.value }.thenBy { it.key }).map { it.key }
}

/** Un partage qui vient de s'arrêter, tel que le rail le montre : qui, de quel cercle, depuis quand. Jamais une position. */
public data class SharedLocationEndedPin(
    val userId: String,
    val name: String?,
    val initials: String,
    val avatarUrl: String?,
    val ring: ServedProfileDecorItem?,
    val circle: SharedLocationCircle?,
    val endedAtMillis: Long,
)

/** `SHARED_LOCATION_REQUEST_KINDS` : demander à prolonger un partage en cours, ou redemander un partage fini (#19204). */
public enum class SharedLocationRequestKind(public val wire: String) {
    EXTEND("extend"),
    REASK("reask"),
}

/** Le corps de `POST /relations/:userId/location/request`. */
@Serializable
public data class SharedLocationRequestBody(val kind: String)

/** La réponse servie : `requestedAt` seul. */
@Serializable
public data class SharedLocationRequestAck(val requestedAt: String? = null)
