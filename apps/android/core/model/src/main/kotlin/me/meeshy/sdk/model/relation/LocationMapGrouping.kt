package me.meeshy.sdk.model.relation

import java.time.ZoneId
import kotlin.math.floor
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.ProfileWhereStamp
import me.meeshy.sdk.model.location.SlippyMap

/**
 * L'ÉPINGLE DIT L'ÂGE DE SA POSITION dès qu'elle n'est plus en direct (#25270), iso `LocationMapPinsLayer.ageStamp` (iOS,
 * #25267) : posée en ligne comme dernière connue hors ligne (#22682, vue E2 : « épingles grisées datées ») — « il y a
 * 7 min », puis l'heure. En direct, rien : l'onde le dit. Une position servie sans heure ne dit aucun âge.
 */
public object UnifiedMapPinStamp {
    public fun of(updatedAtMillis: Long?, isOffline: Boolean, nowMillis: Long, zone: ZoneId = ZoneId.systemDefault()): ProfileWhereStamp? {
        if (updatedAtMillis == null) return null
        if (!isOffline && SharedLocationFreshness.of(updatedAtMillis, nowMillis) is SharedLocationFreshness.Live) return null
        return ProfileWhereStamp.of(updatedAtMillis, nowMillis, zone)
    }
}

/**
 * AU-DELÀ DE 30 ÉPINGLES DE PERSONNES À L'ÉCRAN (#22682), iso `LocationMapGrouping` (iOS, #22664, planche § technique) : les
 * voisines d'une même case de [CELL_SIDE] se regroupent en pastille comptée. La personne choisie et celle qui voyage ne se
 * regroupent jamais ; sous le seuil rien ne change, et l'éventail écarte celles qui partagent un point.
 *
 * Les cases se comptent sur la grille du MONDE au zoom courant (les pixels de la projection), pas sur l'écran : un glisser
 * ne déplace aucune frontière de case, et un groupe ne se défait pas sous le doigt.
 */
public object LocationMapGrouping {
    public const val THRESHOLD: Int = 30
    public const val CELL_SIDE: Double = 72.0

    /** Sous cet écart, aucun rapprochement ne sépare le groupe : le toucher ouvre sa première personne. */
    public const val SPLITTABLE_SPREAD_METERS: Double = 100.0

    public data class Group(val ids: List<String>, val center: ScreenPoint)

    public data class Result(val singles: List<String>, val groups: List<Group>)

    /** Un groupe posé sur la carte : ses membres, et le point géographique de son centre. */
    public data class PlacedGroup(val ids: List<String>, val center: GeoPoint)

    public data class Placed(val singles: List<String>, val groups: List<PlacedGroup>)

    public sealed interface Tap {
        public data class Zoom(val ids: List<String>) : Tap
        public data class Select(val id: String) : Tap
    }

    public fun groups(points: List<Pair<String, ScreenPoint>>, keepApart: Set<String>): Result {
        if (points.size <= THRESHOLD) return Result(points.map { it.first }, emptyList())
        val free = points.filterNot { it.first in keepApart }.sortedBy { it.first }
        val crowded = free.groupBy { (_, at) -> floor(at.x / CELL_SIDE).toInt() to floor(at.y / CELL_SIDE).toInt() }
            .values
            .filter { it.size > 1 }
        val groups = crowded.map { members ->
            Group(
                ids = members.map { it.first },
                center = ScreenPoint(members.sumOf { it.second.x } / members.size, members.sumOf { it.second.y } / members.size),
            )
        }.sortedBy { it.ids.first() }
        val grouped = groups.flatMap { it.ids }.toSet()
        return Result(points.map { it.first }.filterNot { it in grouped }, groups)
    }

    /** Le regroupement posé sur la carte à ce zoom : les cases sur la grille du monde, les centres rendus en positions. */
    public fun place(points: List<Pair<String, GeoPoint>>, keepApart: Set<String>, zoom: Int, tileSize: Int): Placed {
        val screen = points.map { (id, point) -> id to SlippyMap.worldPixel(point, zoom, tileSize).let { (x, y) -> ScreenPoint(x, y) } }
        val result = groups(screen, keepApart)
        return Placed(
            singles = result.singles,
            groups = result.groups.map { PlacedGroup(it.ids, SlippyMap.point(it.center.x, it.center.y, zoom, tileSize)) },
        )
    }

    /** Toucher un groupe : la carte s'en rapproche, ou, s'il tient en un point, sa première personne s'ouvre. */
    public fun tap(members: List<Pair<String, GeoPoint>>): Tap {
        val ids = members.map { it.first }.sorted()
        val spread = members.maxOfOrNull { (_, a) ->
            members.maxOf { (_, b) -> LocationMapRules.distanceMeters(a.latitude, a.longitude, b.latitude, b.longitude) }
        } ?: 0.0
        if (spread >= SPLITTABLE_SPREAD_METERS && ids.size > 1) return Tap.Zoom(ids)
        return ids.firstOrNull()?.let { Tap.Select(it) } ?: Tap.Zoom(ids)
    }
}
