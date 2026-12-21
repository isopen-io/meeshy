package me.meeshy.sdk.model.relation

import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.location.GeoPoint

/** Une personne dans la liste d'une zone : qui elle est, et à quelle distance de la zone et de moi. */
public data class UnifiedMapZonePersonRow(
    val userId: String,
    val name: String?,
    val initials: String,
    val avatarUrl: String?,
    val ring: ServedProfileDecorItem?,
    val circle: SharedLocationCircle,
    val fromZone: UnifiedMapDistance,
    val fromMe: UnifiedMapDistance,
)

/**
 * LA FEUILLE D'UNE ZONE, CÔTÉ PERSONNES (#22648), iso `UnifiedMapZoneSheetModel.rows` (iOS, vues P3 et P3 bis) : les
 * personnes d'un cercle dans l'ordre de [UnifiedMapZonePeople.order], chacune avec ses distances calculées sur l'appareil
 * depuis des positions déjà servies et dites à leur maille ; rien n'est demandé de plus à la passerelle.
 */
public object UnifiedMapZoneRows {
    public fun rows(tab: UnifiedMapZoneTab, pins: List<SharedLocationPin>, zone: GeoPoint, me: GeoPoint?): List<UnifiedMapZonePersonRow> {
        val circle = tab.circle ?: return emptyList()
        val byId = pins.associateBy { it.userId }
        val located = pins.map { UnifiedMapZonePerson(id = it.userId, circle = it.circle, point = it.point) }
        return UnifiedMapZonePeople.order(located, zone, circle).mapNotNull { id ->
            byId[id]?.let { pin ->
                UnifiedMapZonePersonRow(
                    userId = pin.userId,
                    name = pin.name,
                    initials = pin.initials,
                    avatarUrl = pin.avatarUrl,
                    ring = pin.ring,
                    circle = circle,
                    fromZone = UnifiedMapDistance.resolve(zone, pin.point, pin.precision),
                    fromMe = UnifiedMapDistance.resolve(me, pin.point, pin.precision),
                )
            }
        }
    }

    /** Les personnes de chaque onglet de cercle ; [UnifiedMapZoneTab.mounted] n'en garde que les peuplés. */
    public fun byTab(pins: List<SharedLocationPin>, zone: GeoPoint, me: GeoPoint?): Map<UnifiedMapZoneTab, List<UnifiedMapZonePersonRow>> =
        UnifiedMapZoneTab.entries.filter { it.circle != null }.associateWith { rows(it, pins, zone, me) }
}
