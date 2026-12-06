package me.meeshy.app.contacts.circles

import me.meeshy.sdk.model.relation.SharedLocationPin

/** Une entrée du rail : moi, ou une personne localisée. */
internal data class LocationMapRailEntry(val id: String, val isMe: Boolean, val isSelected: Boolean)

/**
 * CE QUE LA CARTE UNIFIÉE MONTE (#21929), iso `UnifiedMapStage` et `UnifiedMapRailModel` (iOS). Aucun état vide (#21420) :
 * sans personne localisée, ni rail ni feuille — la carte, sa densité et ses publications. Le rail, au bord de tête, porte
 * moi d'abord puis chaque personne ; la feuille d'une personne paraît quand on la choisit (et qu'elle est servie), ou
 * quand la carte s'est ouverte pour une personne qui ne partage pas (encore) sa position.
 */
internal data class LocationMapStagePlan(val rail: List<LocationMapRailEntry>, val showsPersonSheet: Boolean) {
    companion object {
        const val ME: String = "me"

        fun of(pins: List<SharedLocationPin>, focusUserId: String?, selectedId: String?): LocationMapStagePlan {
            val rail = if (pins.isEmpty()) {
                emptyList()
            } else {
                listOf(LocationMapRailEntry(ME, isMe = true, isSelected = false)) +
                    pins.map { LocationMapRailEntry(it.userId, isMe = false, isSelected = it.userId == selectedId) }
            }
            val located = selectedId != null && pins.any { it.userId == selectedId }
            val awaited = focusUserId != null && pins.none { it.userId == focusUserId }
            return LocationMapStagePlan(rail = rail, showsPersonSheet = located || awaited)
        }
    }
}
