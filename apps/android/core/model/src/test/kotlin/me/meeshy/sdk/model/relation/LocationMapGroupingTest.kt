package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import java.time.ZoneId
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.location.ProfileWhereStamp
import org.junit.Test

/**
 * HORS LIGNE ET NOMBREUSES, LES ÉPINGLES DE PERSONNES (#22682) — miroir de `LocationMapGroupingTests.swift` et de
 * `LocationMapPinsLayer.lastKnownStamp` (iOS, #22662, #22664) : hors ligne l'épingle dit l'âge de sa position ; au-delà de
 * 30 épingles à l'écran, les voisines d'une même case se regroupent, sauf la personne choisie et celle qui voyage.
 */
class LocationMapGroupingTest {
    private val zone = ZoneId.of("Europe/Paris")
    private val now = 1_800_000_000_000L
    private val minute = 60_000L

    // L'âge de la dernière position connue

    @Test
    fun `hors ligne, l'epingle dit depuis quand sa position est la derniere connue`() {
        assertThat(UnifiedMapPinStamp.of(now - 7 * minute - 10_000L, isOffline = true, nowMillis = now, zone = zone))
            .isEqualTo(ProfileWhereStamp.MinutesAgo(7))
    }

    @Test
    fun `en ligne, une position en direct ne dit aucun age, l'onde le dit`() {
        assertThat(UnifiedMapPinStamp.of(now - 30_000L, isOffline = false, nowMillis = now, zone = zone)).isNull()
    }

    /** #25270, iso `LocationMapPinsLayer.ageStamp` (#25267) : dès qu'elle n'est plus en direct, l'épingle dit son âge. */
    @Test
    fun `en ligne, une position posee dit son age`() {
        assertThat(UnifiedMapPinStamp.of(now - 7 * minute - 10_000L, isOffline = false, nowMillis = now, zone = zone))
            .isEqualTo(ProfileWhereStamp.MinutesAgo(7))
    }

    @Test
    fun `une position sans heure servie ne dit aucun age, meme hors ligne`() {
        assertThat(UnifiedMapPinStamp.of(null, isOffline = true, nowMillis = now, zone = zone)).isNull()
        assertThat(UnifiedMapPinStamp.of(0L, isOffline = true, nowMillis = now, zone = zone)).isNull()
    }

    // Le regroupement

    /** [count] épingles, chacune seule dans sa case de 72 : aucune ne se regroupe d'elle-même. */
    private fun scattered(count: Int, prefix: String = "p"): List<Pair<String, ScreenPoint>> =
        (0 until count).map { "$prefix${it.toString().padStart(2, '0')}" to ScreenPoint(it * 100.0 + 10.0, 10.0) }

    @Test
    fun `jusqu'a 30 epingles, aucune ne se regroupe`() {
        val crowded = scattered(28) + ("a" to ScreenPoint(5_000.0, 10.0)) + ("b" to ScreenPoint(5_001.0, 11.0))

        val result = LocationMapGrouping.groups(crowded, keepApart = emptySet())

        assertThat(result.groups).isEmpty()
        assertThat(result.singles).hasSize(30)
    }

    @Test
    fun `au-dela de 30, les voisines d'une meme case se regroupent, au centre de leurs points`() {
        val crowded = scattered(29) + ("a" to ScreenPoint(5_010.0, 10.0)) + ("b" to ScreenPoint(5_030.0, 30.0))

        val result = LocationMapGrouping.groups(crowded, keepApart = emptySet())

        assertThat(result.groups).containsExactly(LocationMapGrouping.Group(listOf("a", "b"), ScreenPoint(5_020.0, 20.0)))
        assertThat(result.singles).hasSize(29)
        assertThat(result.singles).containsNoneOf("a", "b")
    }

    @Test
    fun `la personne choisie et celle qui voyage ne se regroupent jamais`() {
        val crowded = scattered(28) +
            ("a" to ScreenPoint(5_010.0, 10.0)) + ("b" to ScreenPoint(5_030.0, 30.0)) + ("c" to ScreenPoint(5_020.0, 20.0))

        val result = LocationMapGrouping.groups(crowded, keepApart = setOf("a", "c"))

        assertThat(result.groups).isEmpty()
        assertThat(result.singles).containsAtLeast("a", "b", "c")
    }

    @Test
    fun `les groupes ne dependent pas de l'ordre servi`() {
        val crowded = scattered(29) + ("b" to ScreenPoint(5_030.0, 30.0)) + ("a" to ScreenPoint(5_010.0, 10.0))

        assertThat(LocationMapGrouping.groups(crowded.reversed(), emptySet()))
            .isEqualTo(LocationMapGrouping.groups(crowded, emptySet()).let { it.copy(singles = it.singles.reversed()) })
        assertThat(LocationMapGrouping.groups(crowded, emptySet()).groups.single().ids).containsExactly("a", "b").inOrder()
    }

    @Test
    fun `sur la carte, un groupe se pose au point geographique de son centre`() {
        val paris = GeoPoint(48.8566, 2.3522)
        val people = (0 until 31).map { "p${it.toString().padStart(2, '0')}" to paris }

        val placed = LocationMapGrouping.place(people, keepApart = emptySet(), zoom = 12, tileSize = 256)

        assertThat(placed.singles).isEmpty()
        assertThat(placed.groups).hasSize(1)
        assertThat(placed.groups.single().ids).hasSize(31)
        assertThat(placed.groups.single().center.latitude).isWithin(1e-6).of(paris.latitude)
        assertThat(placed.groups.single().center.longitude).isWithin(1e-6).of(paris.longitude)
    }

    // Toucher un groupe

    @Test
    fun `toucher un groupe etale rapproche la carte de ses membres`() {
        val members = listOf("b" to GeoPoint(48.8566, 2.3522), "a" to GeoPoint(48.8600, 2.3600))

        assertThat(LocationMapGrouping.tap(members)).isEqualTo(LocationMapGrouping.Tap.Zoom(listOf("a", "b")))
    }

    @Test
    fun `un groupe qui tient en un point ouvre sa premiere personne`() {
        val members = listOf("b" to GeoPoint(48.8566, 2.3522), "a" to GeoPoint(48.8566, 2.3523))

        assertThat(LocationMapGrouping.tap(members)).isEqualTo(LocationMapGrouping.Tap.Select("a"))
    }
}
