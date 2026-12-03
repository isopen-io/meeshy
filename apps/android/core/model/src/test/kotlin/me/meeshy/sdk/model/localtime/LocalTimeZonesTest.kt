package me.meeshy.sdk.model.localtime

import com.google.common.truth.Truth.assertThat
import java.time.Instant
import org.junit.Test

/** Les fonctions pures du fuseau (#18739) : le miroir Kotlin de `packages/shared/utils/local-time.ts`. */
class LocalTimeZonesTest {

    private val summer = Instant.parse("2026-07-01T12:00:00Z").toEpochMilli()
    private val winter = Instant.parse("2026-01-15T12:00:00Z").toEpochMilli()

    @Test
    fun `un identifiant IANA reconnu se lit sous sa forme canonique`() {
        assertThat(LocalTimeZones.canonical("Asia/Tokyo")).isEqualTo("Asia/Tokyo")
        assertThat(LocalTimeZones.canonical("America/Argentina/Buenos_Aires")).isEqualTo("America/Argentina/Buenos_Aires")
        assertThat(LocalTimeZones.canonical("UTC")).isEqualTo("UTC")
    }

    @Test
    fun `un decalage brut, une abreviation ou un texte inconnu ne sont pas des fuseaux`() {
        listOf("", "+09:00", "GMT+9", "EST", "Mars/Olympus", "Asia/Tokyo/../x", "a".repeat(65)).forEach {
            assertThat(LocalTimeZones.canonical(it)).isNull()
        }
    }

    @Test
    fun `le decalage se lit a l'instant, heure d'ete comprise`() {
        assertThat(LocalTimeZones.offsetMinutes("Europe/Paris", summer)).isEqualTo(120)
        assertThat(LocalTimeZones.offsetMinutes("Europe/Paris", winter)).isEqualTo(60)
        assertThat(LocalTimeZones.offsetMinutes("Asia/Kolkata", winter)).isEqualTo(330)
        assertThat(LocalTimeZones.offsetMinutes("Nowhere", winter)).isNull()
    }

    @Test
    fun `Paris et Lagos different l'ete, pas l'hiver`() {
        assertThat(LocalTimeZones.differ("Europe/Paris", "Africa/Lagos", summer)).isTrue()
        assertThat(LocalTimeZones.differ("Europe/Paris", "Africa/Lagos", winter)).isFalse()
    }

    @Test
    fun `un fuseau illisible ne differe jamais`() {
        assertThat(LocalTimeZones.differ("Europe/Paris", "Nowhere", summer)).isFalse()
        assertThat(LocalTimeZones.differ("Nowhere", "Asia/Tokyo", summer)).isFalse()
    }
}
