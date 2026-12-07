package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.UnifiedMapFocus

/** Une entrée du rail : moi, ou une personne localisée. */
internal data class LocationMapRailEntry(val id: String, val isMe: Boolean, val isSelected: Boolean)

/** Le rail replié en poignée (vue P1) : le premier avatar et le nombre des autres. */
internal data class LocationMapRailHandle(val leadId: String?, val others: Int)

/**
 * CE QUE LA CARTE UNIFIÉE MONTE (#21929, #22645), iso `UnifiedMapStage` et `UnifiedMapRailModel` (iOS). Aucun état vide
 * (#21420) : sans personne localisée, ni rail ni feuille — la carte, sa densité et ses publications ; une personne
 * attendue qui ne partage pas ne monte rien non plus. Le rail, au bord de tête, porte moi d'abord puis chaque personne,
 * déplié côté amis et replié en poignée côté publications ; la feuille d'une personne paraît quand on la choisit et
 * qu'elle est servie. La densité s'atténue côté amis, derrière des amis localisés seulement ; les épingles d'amis
 * s'atténuent côté publications.
 */
internal data class LocationMapStagePlan(
    val rail: List<LocationMapRailEntry>,
    val showsPersonSheet: Boolean,
    val railExpanded: Boolean = true,
    val handle: LocationMapRailHandle = LocationMapRailHandle(leadId = null, others = 0),
    val densityOpacity: Double = 1.0,
    val peopleOpacity: Double = 1.0,
) {
    companion object {
        const val ME: String = "me"

        fun of(
            pins: List<SharedLocationPin>,
            focusUserId: String?,
            selectedId: String?,
            focus: UnifiedMapFocus = UnifiedMapFocus.FRIENDS,
        ): LocationMapStagePlan {
            val rail = if (pins.isEmpty()) {
                emptyList()
            } else {
                listOf(LocationMapRailEntry(ME, isMe = true, isSelected = false)) +
                    pins.map { LocationMapRailEntry(it.userId, isMe = false, isSelected = it.userId == selectedId) }
            }
            return LocationMapStagePlan(
                rail = rail,
                showsPersonSheet = selectedId != null && pins.any { it.userId == selectedId },
                railExpanded = focus.expandsRail,
                handle = LocationMapRailHandle(leadId = pins.firstOrNull()?.userId, others = maxOf(0, pins.size - 1)),
                densityOpacity = focus.densityOpacity(hasLocatedPeople = pins.isNotEmpty()),
                peopleOpacity = focus.peopleOpacity,
            )
        }
    }
}
