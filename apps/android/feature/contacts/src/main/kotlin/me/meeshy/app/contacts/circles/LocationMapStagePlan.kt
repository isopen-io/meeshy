package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.UnifiedMapFocus
import me.meeshy.sdk.model.relation.UnifiedMapRail
import me.meeshy.sdk.model.relation.UnifiedMapRailEntry
import me.meeshy.sdk.model.relation.UnifiedMapRailModel

/** Une entrée du rail : moi, une personne localisée, ou un partage qui vient de finir (estompé, il se redemande). */
internal data class LocationMapRailEntry(val id: String, val isMe: Boolean, val isSelected: Boolean, val isEnded: Boolean = false)

/** Le rail replié en poignée (vue P1) : le premier avatar et le nombre des autres. */
internal data class LocationMapRailHandle(val leadId: String?, val others: Int)

/**
 * CE QUE LA CARTE UNIFIÉE MONTE (#21929, #22645, #22646), iso `UnifiedMapStage` et `UnifiedMapRailModel` (iOS). Aucun
 * état vide (#21420) : sans personne localisée ni partage fini, ni rail ni feuille — la carte, sa densité et ses
 * publications ; une personne attendue qui ne partage pas ne monte rien non plus. Le rail, au bord de tête, porte moi
 * d'abord, puis les personnes de la plus proche à la plus lointaine ([UnifiedMapRail.located]), puis les partages finis ;
 * il est déplié côté amis et replié en poignée côté publications. La feuille d'une personne paraît quand on la choisit et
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
        const val ME: String = UnifiedMapRailModel.ME_ID

        @Suppress("UNUSED_PARAMETER")
        fun of(
            pins: List<SharedLocationPin>,
            focusUserId: String?,
            selectedId: String?,
            focus: UnifiedMapFocus = UnifiedMapFocus.FRIENDS,
            own: GeoPoint? = null,
            ended: List<String> = emptyList(),
        ): LocationMapStagePlan {
            val located = UnifiedMapRail.located(pins, own)
            val rail = if (located.isEmpty() && ended.isEmpty()) {
                emptyList()
            } else {
                UnifiedMapRailModel.entries(located, ended, selectedId).map { entry ->
                    LocationMapRailEntry(
                        id = entry.id,
                        isMe = entry.kind == UnifiedMapRailEntry.Kind.ME,
                        isSelected = entry.isSelected,
                        isEnded = entry.kind == UnifiedMapRailEntry.Kind.ENDED,
                    )
                }
            }
            val handle = UnifiedMapRailModel.handle(located)
            return LocationMapStagePlan(
                rail = rail,
                showsPersonSheet = selectedId != null && pins.any { it.userId == selectedId },
                railExpanded = focus.expandsRail,
                handle = LocationMapRailHandle(leadId = handle.leadId, others = handle.others),
                densityOpacity = focus.densityOpacity(hasLocatedPeople = pins.isNotEmpty()),
                peopleOpacity = focus.peopleOpacity,
            )
        }
    }
}
