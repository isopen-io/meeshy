package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.NearbyDensityByType
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.NearbyDensityCellSize
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * LA COUCHE PUBLICATIONS DE LA CARTE, SUR ANDROID (#21570) — iso `UnifiedMapPublicationPins`, `UnifiedMapDensity` et
 * `UnifiedMapDensityDiffusion` (iOS, #21558) : quand les épingles paraissent, ce que la densité peint, et dans quel ordre
 * la liste lit les publications du cadre.
 */
class MapPublicationsTest {

    private fun served(raw: String): JsonObject = Json.parseToJsonElement(raw).jsonObject

    private fun publication(id: String, kind: PublicationKind, lat: Double, lng: Double) =
        MapPublication(id = id, kind = kind, point = GeoPoint(lat, lng), haloRadiusMeters = null, distanceMeters = null)

    @Test
    fun `le mode par defaut est la densite, et le bouton fait tourner densite, epingles, liste`() {
        assertThat(MapPublicationMode.DEFAULT).isEqualTo(MapPublicationMode.DENSITY)
        assertThat(MapPublicationMode.DENSITY.next).isEqualTo(MapPublicationMode.PINS)
        assertThat(MapPublicationMode.PINS.next).isEqualTo(MapPublicationMode.LIST)
        assertThat(MapPublicationMode.LIST.next).isEqualTo(MapPublicationMode.DENSITY)
    }

    @Test
    fun `les epingles paraissent des 5 km, par-dessus la densite, mode par defaut compris`() {
        assertThat(MapPublicationRules.showsPins(MapPublicationMode.DENSITY, radiusKm = 5.0)).isTrue()
        assertThat(MapPublicationRules.showsDensity(MapPublicationMode.DENSITY, radiusKm = 5.0)).isTrue()
        assertThat(MapPublicationRules.showsPins(MapPublicationMode.PINS, radiusKm = 2.0)).isTrue()
        assertThat(MapPublicationRules.showsPins(MapPublicationMode.DENSITY, radiusKm = 5.01)).isFalse()
    }

    @Test
    fun `le mode epingles ne peint jamais de nappe, et pose une epingle par zone au-dela de 5 km`() {
        assertThat(MapPublicationRules.showsDensity(MapPublicationMode.PINS, radiusKm = 4.0)).isFalse()
        assertThat(MapPublicationRules.showsDensity(MapPublicationMode.PINS, radiusKm = 600.0)).isFalse()
        assertThat(MapPublicationRules.showsZonePins(MapPublicationMode.PINS, radiusKm = 4.0)).isFalse()
        assertThat(MapPublicationRules.showsZonePins(MapPublicationMode.PINS, radiusKm = 6.0)).isTrue()
        assertThat(MapPublicationRules.showsZonePins(MapPublicationMode.DENSITY, radiusKm = 600.0)).isFalse()
        assertThat(MapPublicationRules.showsPins(MapPublicationMode.PINS, radiusKm = 6.0)).isFalse()
    }

    @Test
    fun `la liste ne pose aucune epingle et demande les publications du cadre a toute echelle, rayon borne`() {
        assertThat(MapPublicationRules.showsPins(MapPublicationMode.LIST, radiusKm = 1.0)).isFalse()
        assertThat(MapPublicationRules.loadsPublications(MapPublicationMode.LIST, radiusKm = 9_000.0)).isTrue()
        assertThat(MapPublicationRules.loadsPublications(MapPublicationMode.DENSITY, radiusKm = 1.0)).isTrue()
        assertThat(MapPublicationRules.loadsPublications(MapPublicationMode.DENSITY, radiusKm = 12.0)).isFalse()
        assertThat(MapPublicationRules.requestedRadiusKm(30_000.0)).isEqualTo(20_000.0)
        assertThat(MapPublicationRules.requestedRadiusKm(3.0)).isEqualTo(3.0)
    }

    @Test
    fun `une zone touchee se trouve par sa cellule, compte servi ou non`() {
        val counted = NearbyDensityCell(48.85, 2.35, 3, NearbyDensityByType(post = 3))
        val uncounted = NearbyDensityCell(48.86, 2.35, 0, null)
        val cells = listOf(counted, uncounted)
        val all = PublicationKind.entries.toSet()

        assertThat(MapZones.hit(GeoPoint(48.852, 2.353), cells, NearbyDensityCellSize.NEIGHBORHOOD, all)).isEqualTo(counted)
        assertThat(MapZones.hit(GeoPoint(48.861, 2.349), cells, NearbyDensityCellSize.NEIGHBORHOOD, all)).isEqualTo(uncounted)
        assertThat(MapZones.hit(GeoPoint(48.80, 2.35), cells, NearbyDensityCellSize.NEIGHBORHOOD, all)).isNull()
    }

    @Test
    fun `une zone liste les publications de sa cellule, sur un rayon qui la couvre`() {
        val zone = MapZone(NearbyDensityCell(48.85, 2.35, 2, NearbyDensityByType(post = 1, reel = 1)), NearbyDensityCellSize.NEIGHBORHOOD)
        val inside = MapPublication("in", PublicationKind.POST, GeoPoint(48.853, 2.352), null, null)
        val reel = MapPublication("reel", PublicationKind.REEL, GeoPoint(48.851, 2.349), null, null)
        val outside = MapPublication("out", PublicationKind.POST, GeoPoint(48.87, 2.35), null, null)

        assertThat(zone.radiusKm).isWithin(0.01).of(0.01 * 111.32 * Math.sqrt(2.0) / 2 * 1.02)
        assertThat(zone.publications(listOf(inside, reel, outside), setOf(PublicationKind.POST)).map { it.id }).containsExactly("in")
    }

    @Test
    fun `une epingle par zone porte le compte des types allumes, sans chiffre sans compte, la plus fournie d'abord`() {
        val small = NearbyDensityCell(1.0, 1.0, 2, NearbyDensityByType(post = 2))
        val big = NearbyDensityCell(2.0, 2.0, 9, NearbyDensityByType(post = 4, reel = 5))
        val silent = NearbyDensityCell(3.0, 3.0, 0, null)

        val all = MapZonePins.shown(listOf(small, silent, big), PublicationKind.entries.toSet())
        assertThat(all.map { it.count }).containsExactly(9, 2, null).inOrder()

        val reels = MapZonePins.shown(listOf(small, silent, big), setOf(PublicationKind.REEL))
        assertThat(reels.map { it.cell to it.count }).containsExactly(big to 5)
    }

    @Test
    fun `la maille demandee suit le rayon regarde`() {
        assertThat(MapPublicationRules.cellSize(radiusKm = 3.0)).isEqualTo(NearbyDensityCellSize.NEIGHBORHOOD)
        assertThat(MapPublicationRules.cellSize(radiusKm = 40.0)).isEqualTo(NearbyDensityCellSize.CITY)
        assertThat(MapPublicationRules.cellSize(radiusKm = 400.0)).isEqualTo(NearbyDensityCellSize.REGION)
    }

    @Test
    fun `le rayon d'une emprise est la moitie de sa plus grande etendue au sol`() {
        val bounds = SharedLocationBounds.of(minLongitude = 2.0, minLatitude = 0.0, maxLongitude = 2.1, maxLatitude = 0.05)!!
        assertThat(MapPublicationRules.radiusKm(bounds)).isWithin(0.1).of(5.566)
    }

    @Test
    fun `la liste lit les publications du cadre de la plus proche a la plus lointaine, types allumes seulement`() {
        val center = GeoPoint(48.85, 2.35)
        val far = publication("far", PublicationKind.POST, 48.90, 2.35)
        val near = publication("near", PublicationKind.REEL, 48.851, 2.35)
        val mid = publication("mid", PublicationKind.STORY, 48.86, 2.35)
        val off = publication("off", PublicationKind.POST, 48.8505, 2.35)

        val listed = MapPublicationRules.listed(
            listOf(far, near, mid, off),
            center = center,
            enabled = setOf(PublicationKind.REEL, PublicationKind.STORY),
        )

        assertThat(listed.map { it.publication.id }).containsExactly("near", "mid").inOrder()
        assertThat(listed.first().distanceMeters).isWithin(5.0).of(111.0)
    }

    @Test
    fun `une publication servie se plante a son point consenti, longitude d'abord en GeoJSON`() {
        val parsed = MapPublication.from(
            served("""{"id":"p1","type":"REEL","geoPoint":{"type":"Point","coordinates":[2.35,48.85]},"geoPrecision":"NEIGHBORHOOD","distanceMeters":420}"""),
        )

        assertThat(parsed?.id).isEqualTo("p1")
        assertThat(parsed?.kind).isEqualTo(PublicationKind.REEL)
        assertThat(parsed?.point).isEqualTo(GeoPoint(48.85, 2.35))
        assertThat(parsed?.haloRadiusMeters).isWithin(0.01).of(556.6)
        assertThat(parsed?.distanceMeters).isEqualTo(420.0)
    }

    @Test
    fun `sans point consenti, avec un point illisible ou pour un statut, la publication n'a pas d'epingle`() {
        assertThat(MapPublication.from(served("""{"id":"p1","type":"POST","location":{"latitude":1,"longitude":2}}"""))).isNull()
        assertThat(MapPublication.from(served("""{"id":"p1","type":"POST","geoPoint":{"coordinates":[2.35]}}"""))).isNull()
        assertThat(MapPublication.from(served("""{"id":"p1","type":"POST","geoPoint":"oops"}"""))).isNull()
        assertThat(MapPublication.from(served("""{"id":"p1","type":"STATUS","geoPoint":{"coordinates":[2.35,48.85]}}"""))).isNull()
    }

    @Test
    fun `un point exact n'a pas de halo`() {
        val parsed = MapPublication.from(
            served("""{"id":"p1","type":"POST","geoPoint":{"coordinates":[2.35,48.85]},"geoPrecision":"EXACT"}"""),
        )
        assertThat(parsed?.haloRadiusMeters).isNull()
    }

    @Test
    fun `une cellule typee peint la part de chaque type allume, d'autant plus vive qu'elle est fournie`() {
        val cell = NearbyDensityCell(1.0, 2.0, count = 4, byType = NearbyDensityByType(post = 3, reel = 1))

        val paint = MapDensity.paint(cell, enabled = PublicationKind.entries.toSet(), peak = 8)

        assertThat(paint).isEqualTo(
            MapDensityPaint.Typed(mapOf(PublicationKind.POST to 0.75, PublicationKind.REEL to 0.25), intensity = 0.5),
        )
    }

    @Test
    fun `une cellule masquee sous le seuil se peint en gris neutre, et seulement quand tous les types sont allumes`() {
        val masked = NearbyDensityCell(1.0, 2.0, count = 3, byType = null)

        assertThat(MapDensity.paint(masked, PublicationKind.entries.toSet(), peak = 8)).isEqualTo(MapDensityPaint.Neutral)
        assertThat(MapDensity.paint(masked, setOf(PublicationKind.POST), peak = 8)).isNull()
        assertThat(MapDensityTint.of(MapDensityPaint.Neutral)).isEqualTo(MapDensityTint(0x9C / 255.0, 0xA3 / 255.0, 0xAF / 255.0, 0.22))
    }

    @Test
    fun `le pic se renormalise aux types allumes`() {
        val cells = listOf(
            NearbyDensityCell(0.0, 0.0, 9, NearbyDensityByType(post = 9)),
            NearbyDensityCell(1.0, 1.0, 5, NearbyDensityByType(reel = 5)),
            NearbyDensityCell(2.0, 2.0, 3, null),
        )
        assertThat(MapDensity.peak(cells, setOf(PublicationKind.REEL))).isEqualTo(5)
    }

    @Test
    fun `la teinte melange les couleurs des types et sa vivacite va de 0,2 a 0,95`() {
        val tint = MapDensityTint.of(MapDensityPaint.Typed(mapOf(PublicationKind.POST to 1.0), intensity = 1.0))
        assertThat(tint.red).isWithin(1e-9).of(0x63 / 255.0)
        assertThat(tint.blue).isWithin(1e-9).of(0xF1 / 255.0)
        assertThat(tint.alpha).isWithin(1e-9).of(0.95)
        assertThat(MapDensity.vividness(0.0)).isWithin(1e-9).of(0.2)
    }

    @Test
    fun `le degrade diffus garde sa teinte au coeur et sa portee reste sous la cellule`() {
        assertThat(MapDensityDiffusion.REACH_IN_CELLS).isEqualTo(0.75)
        assertThat(MapDensityDiffusion.stops(alpha = 0.5)).containsExactly(
            MapDensityDiffusion.Stop(0.0, 0.5),
            MapDensityDiffusion.Stop(0.4, 0.46),
            MapDensityDiffusion.Stop(0.75, 0.225),
            MapDensityDiffusion.Stop(1.0, 0.0),
        ).inOrder()
    }

    @Test
    fun `une publication s'ouvre par le lien que la navigation recoit deja`() {
        fun of(kind: PublicationKind) = MapPublicationLink.of(MapPublication("abc", kind, GeoPoint(0.0, 0.0), null, null))
        assertThat(of(PublicationKind.POST)).isEqualTo("https://meeshy.me/feeds/post/abc")
        assertThat(of(PublicationKind.REEL)).isEqualTo("https://meeshy.me/reel/abc")
        assertThat(of(PublicationKind.STORY)).isEqualTo("https://meeshy.me/story/abc")
    }

    /** La charge réelle de `GET /social/posts?scope=nearby` pour une publication placée par sa VILLE (`postScalarSelect`). */
    @Test
    fun `une publication placee par sa ville se lit en zone avec le nom de la ville`() {
        val origin = MapPublication.from(
            served(
                """
                {"id":"6650f0c2a1b2c3d4e5f60718","authorId":"6650f0c2a1b2c3d4e5f60001","type":"POST","visibility":"PUBLIC",
                 "content":"bonjour","geoPoint":{"type":"Point","coordinates":[2.2,48.9]},"geoPrecision":"CITY",
                 "geoSource":"ORIGIN","originCity":"Courbevoie","originCountryCode":"fr","communityId":null,
                 "distanceMeters":812.4,"unknownFutureKey":{"a":1}}
                """.trimIndent(),
            ),
        )!!

        assertThat(origin.geoSource).isEqualTo(PublicationGeoSource.ORIGIN)
        assertThat(origin.isOriginZone).isTrue()
        assertThat(origin.zoneLabel).isEqualTo("Courbevoie")
        assertThat(origin.originCountryCode).isEqualTo("FR")
        assertThat(origin.point).isEqualTo(GeoPoint(48.9, 2.2))
        assertThat(origin.zoneRadiusMeters).isWithin(1.0).of(5_566.0)
    }

    @Test
    fun `un lieu nomme reste une epingle precise, sans libelle de ville`() {
        val place = MapPublication.from(
            served(
                """{"id":"p1","type":"REEL","geoPoint":{"type":"Point","coordinates":[2.3522,48.8566]},"geoPrecision":"NEIGHBORHOOD",
                   "geoSource":"PLACE","originCity":"Courbevoie","originCountryCode":"FR"}""",
            ),
        )!!

        assertThat(place.isOriginZone).isFalse()
        assertThat(place.zoneLabel).isNull()
        assertThat(place.zoneRadiusMeters).isNull()
    }

    @Test
    fun `une publication anterieure sans geoSource se lit comme un lieu, une source inconnue aussi`() {
        val legacy = MapPublication.from(served("""{"id":"p2","type":"STORY","geoPoint":{"type":"Point","coordinates":[2.0,48.0]}}"""))!!
        val future = MapPublication.from(
            served("""{"id":"p3","type":"POST","geoPoint":{"type":"Point","coordinates":[2.0,48.0]},"geoSource":"SATELLITE","originCity":null}"""),
        )!!

        assertThat(legacy.geoSource).isEqualTo(PublicationGeoSource.PLACE)
        assertThat(legacy.originCity).isNull()
        assertThat(future.geoSource).isEqualTo(PublicationGeoSource.PLACE)
        assertThat(future.originCity).isNull()
    }

    @Test
    fun `une origine sans ville reste une zone, sans libelle`() {
        val anonymous = MapPublication.from(
            served("""{"id":"p4","type":"POST","geoPoint":{"type":"Point","coordinates":[2.0,48.0]},"geoSource":"ORIGIN","originCity":"  "}"""),
        )!!

        assertThat(anonymous.isOriginZone).isTrue()
        assertThat(anonymous.zoneLabel).isNull()
        assertThat(anonymous.zoneRadiusMeters).isNotNull()
    }
}
