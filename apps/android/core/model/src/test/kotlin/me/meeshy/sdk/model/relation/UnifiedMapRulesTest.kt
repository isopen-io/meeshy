package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.NearbyDensityByType
import me.meeshy.sdk.model.NearbyDensityCell
import me.meeshy.sdk.model.location.GeoPoint
import org.junit.Test

/**
 * LA CARTE UNIFIÉE, SES RÈGLES, SUR ANDROID (#22644) — miroir de `UnifiedMapRulesTests.swift` (iOS, #21323) : quelle
 * couche a le focus, ce qu'un toucher choisit, ce que l'entrée ouvre, ce que les boutons font tourner, dans quel ordre le
 * rail range les personnes, qui vient au balayage, quelle distance se dit, quelles actions le lien ouvre, et comment la
 * feuille d'une zone se nomme et se range.
 */
class UnifiedMapRulesTest {

    private fun person(id: String, circle: SharedLocationCircle?, meters: Double? = null) =
        NearbyPlacement(id = id, circle = circle, distanceMeters = meters)

    // Focus selon l'entrée

    @Test
    fun `le bouton de Chats ouvre les amis, celui de Feed les publications`() {
        assertThat(UnifiedMapEntry.Chats.focus).isEqualTo(UnifiedMapFocus.FRIENDS)
        assertThat(UnifiedMapEntry.Feed.focus).isEqualTo(UnifiedMapFocus.PUBLICATIONS)
        assertThat(UnifiedMapEntry.Person("awa").focus).isEqualTo(UnifiedMapFocus.FRIENDS)
        assertThat(UnifiedMapEntry.Place.focus).isEqualTo(UnifiedMapFocus.PUBLICATIONS)
    }

    @Test
    fun `seule l'entree par une personne arrive avec quelqu'un de choisi`() {
        assertThat(UnifiedMapEntry.Person("awa").selectedPersonId).isEqualTo("awa")
        assertThat(UnifiedMapEntry.Chats.selectedPersonId).isNull()
        assertThat(UnifiedMapEntry.Feed.selectedPersonId).isNull()
        assertThat(UnifiedMapEntry.Place.selectedPersonId).isNull()
    }

    // Opacités et rail

    @Test
    fun `la couche sans focus s'attenue sans disparaitre, et le rail n'est deplie que cote amis`() {
        assertThat(UnifiedMapFocus.PUBLICATIONS.densityOpacity).isEqualTo(1.0)
        assertThat(UnifiedMapFocus.FRIENDS.densityOpacity).isEqualTo(0.3)
        assertThat(UnifiedMapFocus.FRIENDS.expandsRail).isTrue()
        assertThat(UnifiedMapFocus.PUBLICATIONS.expandsRail).isFalse()
    }

    @Test
    fun `les epingles d'amis s'attenuent cote publications, sans jamais disparaitre`() {
        assertThat(UnifiedMapFocus.FRIENDS.peopleOpacity).isEqualTo(1.0)
        assertThat(UnifiedMapFocus.PUBLICATIONS.peopleOpacity).isEqualTo(0.55)
    }

    @Test
    fun `seule sur la carte, sans ami localise, la densite reste pleine meme cote amis`() {
        assertThat(UnifiedMapFocus.FRIENDS.densityOpacity(hasLocatedPeople = false)).isEqualTo(1.0)
        assertThat(UnifiedMapFocus.FRIENDS.densityOpacity(hasLocatedPeople = true)).isEqualTo(0.3)
        assertThat(UnifiedMapFocus.PUBLICATIONS.densityOpacity(hasLocatedPeople = true)).isEqualTo(1.0)
    }

    // Toucher

    @Test
    fun `toucher une zone dense ou une publication passe cote publications, un ami ou le rail, cote amis`() {
        assertThat(UnifiedMapFocus.FRIENDS.after(UnifiedMapTouch.DENSE_ZONE)).isEqualTo(UnifiedMapFocus.PUBLICATIONS)
        assertThat(UnifiedMapFocus.FRIENDS.after(UnifiedMapTouch.PUBLICATION)).isEqualTo(UnifiedMapFocus.PUBLICATIONS)
        assertThat(UnifiedMapFocus.PUBLICATIONS.after(UnifiedMapTouch.PERSON)).isEqualTo(UnifiedMapFocus.FRIENDS)
        assertThat(UnifiedMapFocus.PUBLICATIONS.after(UnifiedMapTouch.RAIL)).isEqualTo(UnifiedMapFocus.FRIENDS)
    }

    @Test
    fun `toucher la carte a vide ne change pas le focus`() {
        assertThat(UnifiedMapFocus.PUBLICATIONS.after(UnifiedMapTouch.EMPTY_MAP)).isEqualTo(UnifiedMapFocus.PUBLICATIONS)
        assertThat(UnifiedMapFocus.FRIENDS.after(UnifiedMapTouch.EMPTY_MAP)).isEqualTo(UnifiedMapFocus.FRIENDS)
    }

    // Boutons flottants

    @Test
    fun `le bouton d'affichage tourne et se retient d'une ouverture a l'autre`() {
        assertThat(MapPublicationMode.DENSITY.next).isEqualTo(MapPublicationMode.PINS)
        assertThat(MapPublicationMode.PINS.next).isEqualTo(MapPublicationMode.LIST)
        assertThat(MapPublicationMode.LIST.next).isEqualTo(MapPublicationMode.DENSITY)
        assertThat(MapPublicationMode.fromStorage(MapPublicationMode.LIST.storageValue)).isEqualTo(MapPublicationMode.LIST)
        assertThat(MapPublicationMode.fromStorage("carte")).isEqualTo(MapPublicationMode.DENSITY)
        assertThat(MapPublicationMode.fromStorage(null)).isEqualTo(MapPublicationMode.DENSITY)
    }

    @Test
    fun `le bouton de fond tourne, plan, satellite, relief, puis plan`() {
        assertThat(UnifiedMapStyle.STANDARD.next).isEqualTo(UnifiedMapStyle.SATELLITE)
        assertThat(UnifiedMapStyle.SATELLITE.next).isEqualTo(UnifiedMapStyle.RELIEF)
        assertThat(UnifiedMapStyle.RELIEF.next).isEqualTo(UnifiedMapStyle.STANDARD)
    }

    @Test
    fun `un fond retenu qu'on ne reconnait plus revient au plan`() {
        assertThat(UnifiedMapStyle.fromStorage("satellite")).isEqualTo(UnifiedMapStyle.SATELLITE)
        assertThat(UnifiedMapStyle.fromStorage("globe")).isEqualTo(UnifiedMapStyle.STANDARD)
        assertThat(UnifiedMapStyle.fromStorage(null)).isEqualTo(UnifiedMapStyle.STANDARD)
    }

    @Test
    fun `un fond sans source de tuiles est saute, et retenu il revient au plan (#22660)`() {
        val served = UnifiedMapStyle.SERVED_BY_TILES
        assertThat(served).containsExactly(UnifiedMapStyle.STANDARD, UnifiedMapStyle.SATELLITE)
        assertThat(UnifiedMapStyle.STANDARD.next(served)).isEqualTo(UnifiedMapStyle.SATELLITE)
        assertThat(UnifiedMapStyle.SATELLITE.next(served)).isEqualTo(UnifiedMapStyle.STANDARD)
        assertThat(UnifiedMapStyle.fromStorage("relief", served)).isEqualTo(UnifiedMapStyle.STANDARD)
        assertThat(UnifiedMapStyle.fromStorage("satellite", served)).isEqualTo(UnifiedMapStyle.SATELLITE)
    }

    // Ordre du rail

    @Test
    fun `avec ma position, le rail va du plus pres au plus loin, les distances inconnues a la fin`() {
        val order = UnifiedMapRail.order(
            listOf(
                person("tariq", SharedLocationCircle.FRIEND, meters = 8_000.0),
                person("ines", SharedLocationCircle.CLOSE),
                person("awa", SharedLocationCircle.CLOSE, meters = 1_200.0),
                person("mina", SharedLocationCircle.BLOOD, meters = 4_800.0),
            ),
            names = emptyMap(),
        )
        assertThat(order).containsExactly("awa", "mina", "tariq", "ines").inOrder()
    }

    @Test
    fun `sans ma position, le rail se range par cercle (Sang, Proche, Ami) puis par nom, sans casse ni accent`() {
        val order = UnifiedMapRail.order(
            listOf(
                person("u1", SharedLocationCircle.FRIEND),
                person("u2", SharedLocationCircle.CLOSE),
                person("u3", SharedLocationCircle.BLOOD),
                person("u4", SharedLocationCircle.CLOSE),
                person("u5", null),
            ),
            names = mapOf("u1" to "Tariq", "u2" to "Inès", "u3" to "Mina", "u4" to "awa", "u5" to "Zoé"),
        )
        assertThat(order).containsExactly("u3", "u4", "u2", "u1", "u5").inOrder()
    }

    @Test
    fun `deux noms identiques se departagent par l'identifiant`() {
        val order = UnifiedMapRail.order(
            listOf(person("b", SharedLocationCircle.FRIEND), person("a", SharedLocationCircle.FRIEND)),
            names = mapOf("a" to "Léa", "b" to "Lea"),
        )
        assertThat(order).containsExactly("a", "b").inOrder()
    }

    // Balayage

    @Test
    fun `balayer passe a la personne suivante ou precedente dans l'ordre du rail`() {
        val rail = listOf("awa", "leo", "mina")
        assertThat(UnifiedMapRail.neighbor("leo", rail, UnifiedMapRail.Direction.NEXT)).isEqualTo("mina")
        assertThat(UnifiedMapRail.neighbor("leo", rail, UnifiedMapRail.Direction.PREVIOUS)).isEqualTo("awa")
    }

    @Test
    fun `en bout de rail la fiche resiste, sans boucle`() {
        val rail = listOf("awa", "leo", "mina")
        assertThat(UnifiedMapRail.neighbor("mina", rail, UnifiedMapRail.Direction.NEXT)).isNull()
        assertThat(UnifiedMapRail.neighbor("awa", rail, UnifiedMapRail.Direction.PREVIOUS)).isNull()
    }

    @Test
    fun `une personne sortie du rail rend la main a la premiere, un rail vide ne rend personne`() {
        assertThat(UnifiedMapRail.neighbor("sofia", listOf("awa", "leo"), UnifiedMapRail.Direction.NEXT)).isEqualTo("awa")
        assertThat(UnifiedMapRail.neighbor("sofia", listOf("awa", "leo"), UnifiedMapRail.Direction.PREVIOUS)).isEqualTo("awa")
        assertThat(UnifiedMapRail.neighbor(null, listOf("awa", "leo"), UnifiedMapRail.Direction.NEXT)).isEqualTo("awa")
        assertThat(UnifiedMapRail.neighbor("awa", emptyList(), UnifiedMapRail.Direction.NEXT)).isNull()
    }

    // Les personnes autour d'une zone

    private val zone = GeoPoint(48.8700, 2.3650)

    private fun located(id: String, circle: SharedLocationCircle?, latitude: Double) =
        UnifiedMapZonePerson(id = id, circle = circle, point = GeoPoint(latitude, 2.3650))

    @Test
    fun `la liste d'une zone range un cercle de la personne la plus proche de la ZONE a la plus eloignee`() {
        val people = listOf(
            located("ines", SharedLocationCircle.CLOSE, 48.8900),
            located("awa", SharedLocationCircle.CLOSE, 48.8730),
            located("mina", SharedLocationCircle.BLOOD, 48.8701),
            located("leo", SharedLocationCircle.FRIEND, 48.8705),
        )
        assertThat(UnifiedMapZonePeople.order(people, zone, SharedLocationCircle.CLOSE)).containsExactly("awa", "ines").inOrder()
        assertThat(UnifiedMapZonePeople.order(people, zone, SharedLocationCircle.BLOOD)).containsExactly("mina")
        assertThat(UnifiedMapZonePeople.order(people, zone, SharedLocationCircle.FRIEND)).containsExactly("leo")
    }

    @Test
    fun `un cercle sans personne localisee rend une liste vide, un cercle non servi n'entre dans aucune`() {
        val people = listOf(located("awa", SharedLocationCircle.CLOSE, 48.8730), located("zoe", null, 48.8701))
        assertThat(UnifiedMapZonePeople.order(people, zone, SharedLocationCircle.BLOOD)).isEmpty()
        assertThat(UnifiedMapZonePeople.order(people, zone, SharedLocationCircle.CLOSE)).containsExactly("awa")
    }

    // Distance libellée

    private val me = GeoPoint(48.8566, 2.3522)

    @Test
    fun `un partage exact donne la distance et les minutes a pied`() {
        val distance = UnifiedMapDistance.resolve(from = me, to = GeoPoint(48.8666, 2.3522), precision = SharedLocationPrecision.EXACT)
        assertThat(distance).isInstanceOf(UnifiedMapDistance.Exact::class.java)
        val exact = distance as UnifiedMapDistance.Exact
        assertThat(exact.meters).isGreaterThan(1_050.0)
        assertThat(exact.meters).isLessThan(1_170.0)
        assertThat(exact.walkingMinutes).isEqualTo(14)
    }

    @Test
    fun `un partage au quartier ne dit qu'a environ, au kilometre, jamais sous la maille`() {
        val far = UnifiedMapDistance.resolve(from = me, to = GeoPoint(48.9366, 2.3522), precision = SharedLocationPrecision.NEIGHBORHOOD)
        assertThat(far).isEqualTo(UnifiedMapDistance.Approximate(9_000.0))
        val near = UnifiedMapDistance.resolve(from = me, to = GeoPoint(48.8576, 2.3522), precision = SharedLocationPrecision.NEIGHBORHOOD)
        assertThat(near).isEqualTo(UnifiedMapDistance.Approximate(1_000.0))
    }

    @Test
    fun `un partage a la ville s'arrondit a la dizaine de kilometres`() {
        val distance = UnifiedMapDistance.resolve(from = me, to = GeoPoint(49.0566, 2.3522), precision = SharedLocationPrecision.CITY)
        assertThat(distance).isEqualTo(UnifiedMapDistance.Approximate(20_000.0))
    }

    @Test
    fun `une distance deja mesuree se dit avec la meme maille que la position servie`() {
        assertThat(UnifiedMapDistance.ofMeters(1_200.0, SharedLocationPrecision.CITY)).isEqualTo(UnifiedMapDistance.Approximate(10_000.0))
        assertThat(UnifiedMapDistance.ofMeters(2_600.0, SharedLocationPrecision.NEIGHBORHOOD)).isEqualTo(UnifiedMapDistance.Approximate(3_000.0))
        assertThat(UnifiedMapDistance.ofMeters(1_200.0, SharedLocationPrecision.EXACT)).isEqualTo(UnifiedMapDistance.Exact(1_200.0, 15))
        assertThat(UnifiedMapDistance.ofMeters(null, SharedLocationPrecision.EXACT)).isEqualTo(UnifiedMapDistance.Unknown)
        assertThat(UnifiedMapDistance.ofMeters(Double.NaN, SharedLocationPrecision.EXACT)).isEqualTo(UnifiedMapDistance.Unknown)
    }

    @Test
    fun `sans ma position, aucune distance ne s'invente`() {
        val distance = UnifiedMapDistance.resolve(from = null, to = GeoPoint(48.86, 2.35), precision = SharedLocationPrecision.EXACT)
        assertThat(distance).isEqualTo(UnifiedMapDistance.Unknown)
    }

    // Actions selon le lien

    @Test
    fun `un Ami, appeler, ecrire, Bring, pas de talkie`() {
        val actions = UnifiedMapPersonActions.offered(SharedLocationCircle.FRIEND, isOffline = false, bringIsAvailable = true)
        assertThat(actions).containsExactly(UnifiedMapPersonAction.CALL, UnifiedMapPersonAction.WRITE, UnifiedMapPersonAction.BRING).inOrder()
    }

    @Test
    fun `un Proche et un Sang, le talkie s'ajoute`() {
        val all = listOf(UnifiedMapPersonAction.CALL, UnifiedMapPersonAction.WRITE, UnifiedMapPersonAction.TALKIE, UnifiedMapPersonAction.BRING)
        assertThat(UnifiedMapPersonActions.offered(SharedLocationCircle.CLOSE, isOffline = false, bringIsAvailable = true)).isEqualTo(all)
        assertThat(UnifiedMapPersonActions.offered(SharedLocationCircle.BLOOD, isOffline = false, bringIsAvailable = true)).isEqualTo(all)
    }

    @Test
    fun `un Bring que la passerelle ne sert pas est absent`() {
        assertThat(UnifiedMapPersonActions.offered(SharedLocationCircle.CLOSE, isOffline = false, bringIsAvailable = false))
            .containsExactly(UnifiedMapPersonAction.CALL, UnifiedMapPersonAction.WRITE, UnifiedMapPersonAction.TALKIE).inOrder()
    }

    @Test
    fun `un cercle non servi n'ouvre que ce qui ne depend pas du cercle`() {
        assertThat(UnifiedMapPersonActions.offered(null, isOffline = false, bringIsAvailable = true))
            .containsExactly(UnifiedMapPersonAction.CALL, UnifiedMapPersonAction.WRITE).inOrder()
    }

    @Test
    fun `hors ligne, seul ecrire reste, il part en file`() {
        assertThat(UnifiedMapPersonActions.offered(SharedLocationCircle.BLOOD, isOffline = true, bringIsAvailable = true))
            .containsExactly(UnifiedMapPersonAction.WRITE)
    }

    // La feuille d'une zone

    private val allKinds = PublicationKind.entries.toSet()

    private fun cell(post: Int = 0, reel: Int = 0, story: Int = 0) =
        NearbyDensityCell(cellLat = 48.86, cellLng = 2.35, count = post + reel + story, byType = NearbyDensityByType(post, reel, story))

    private val masked = NearbyDensityCell(cellLat = 48.86, cellLng = 2.35, count = 0, byType = null)

    @Test
    fun `une zone se nomme par son type dominant, a egalite ou sous le seuil elle est melee`() {
        assertThat(MapDensity.dominant(cell(post = 2, reel = 6, story = 2), allKinds)).isEqualTo(PublicationKind.REEL)
        assertThat(MapDensity.dominant(cell(post = 3, reel = 3), allKinds)).isNull()
        assertThat(MapDensity.dominant(masked, allKinds)).isNull()
    }

    @Test
    fun `le type dominant ne se lit que sur les types allumes`() {
        assertThat(MapDensity.dominant(cell(post = 2, reel = 6, story = 3), setOf(PublicationKind.POST, PublicationKind.STORY)))
            .isEqualTo(PublicationKind.STORY)
        assertThat(MapDensity.dominant(cell(reel = 6), setOf(PublicationKind.STORY))).isNull()
    }

    @Test
    fun `l'intitule d'une zone dit surtout un type, ou une zone melee, jamais un compte`() {
        assertThat(UnifiedMapZoneHeadline.of(cell(post = 1, reel = 5), allKinds)).isEqualTo(UnifiedMapZoneHeadline.Mostly(PublicationKind.REEL))
        assertThat(UnifiedMapZoneHeadline.of(masked, allKinds)).isEqualTo(UnifiedMapZoneHeadline.Mixed)
    }

    @Test
    fun `les onglets d'une zone, les publications d'abord, puis seulement les cercles qui ont quelqu'un`() {
        val tabs = UnifiedMapZoneTab.mounted(
            mapOf(
                UnifiedMapZoneTab.FRIENDS to emptyList(),
                UnifiedMapZoneTab.BLOOD to listOf("mina"),
                UnifiedMapZoneTab.CLOSE to listOf("awa", "ines"),
            ),
        )
        assertThat(tabs).containsExactly(UnifiedMapZoneTab.PUBLICATIONS, UnifiedMapZoneTab.CLOSE, UnifiedMapZoneTab.BLOOD).inOrder()
        assertThat(UnifiedMapZoneTab.mounted(emptyMap<UnifiedMapZoneTab, List<String>>())).containsExactly(UnifiedMapZoneTab.PUBLICATIONS)
    }

    @Test
    fun `chaque onglet de personnes liste un cercle, celui des publications aucun`() {
        assertThat(UnifiedMapZoneTab.PUBLICATIONS.circle).isNull()
        assertThat(UnifiedMapZoneTab.FRIENDS.circle).isEqualTo(SharedLocationCircle.FRIEND)
        assertThat(UnifiedMapZoneTab.CLOSE.circle).isEqualTo(SharedLocationCircle.CLOSE)
        assertThat(UnifiedMapZoneTab.BLOOD.circle).isEqualTo(SharedLocationCircle.BLOOD)
    }
}
