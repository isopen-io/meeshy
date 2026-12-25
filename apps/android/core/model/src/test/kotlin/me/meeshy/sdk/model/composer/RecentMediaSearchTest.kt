package me.meeshy.sdk.model.composer

import com.google.common.truth.Truth.assertThat
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.Locale
import org.junit.Test

class RecentMediaSearchTest {
    private val names = mapOf(
        RecentMediaFilter.FAVORITES to "Favoris",
        RecentMediaFilter.VIDEOS to "Vidéos",
        RecentMediaFilter.IMAGES to "Images",
    )

    private fun match(query: String, albums: List<String> = listOf("Vacances", "Écran")) =
        RecentMediaSearch.match(query, names, albums, Locale.FRENCH, ZoneOffset.UTC, LocalDate.of(2026, 6, 15))

    private fun period(from: String, until: String) = RecentMediaSearchMatch.Period(
        LocalDate.parse(from).atStartOfDay().toEpochSecond(ZoneOffset.UTC),
        LocalDate.parse(until).atStartOfDay().toEpochSecond(ZoneOffset.UTC),
    )

    @Test
    fun `une année, un mois et les deux mènent à leur période`() {
        assertThat(match("2024")).isEqualTo(period("2024-01-01", "2025-01-01"))
        assertThat(match("mai 2025")).isEqualTo(period("2025-05-01", "2025-06-01"))
        assertThat(match("Décembre 2025")).isEqualTo(period("2025-12-01", "2026-01-01"))
    }

    @Test
    fun `un mois sans année est le dernier passé`() {
        assertThat(match("mai")).isEqualTo(period("2026-05-01", "2026-06-01"))
        assertThat(match("aout")).isEqualTo(period("2025-08-01", "2025-09-01"))
    }

    @Test
    fun `un filtre puis un album répondent à trois lettres, sans accent ni casse`() {
        assertThat(match("VIDE")).isEqualTo(RecentMediaSearchMatch.Filter(RecentMediaFilter.VIDEOS))
        assertThat(match("ecr")).isEqualTo(RecentMediaSearchMatch.Album("Écran"))
        assertThat(match("vi")).isNull()
        assertThat(match("  ")).isNull()
        assertThat(match("zzz")).isNull()
    }

    @Test
    fun `un saut tombe sur le premier média créé avant la fin de la période`() {
        val dates = listOf(90L, 80L, 80L, 50L, 10L)
        assertThat(RecentMediaRollLaw.landing(dates.size, 81L, dates::get)).isEqualTo(1)
        assertThat(RecentMediaRollLaw.landing(dates.size, 100L, dates::get)).isEqualTo(0)
        assertThat(RecentMediaRollLaw.landing(dates.size, 10L, dates::get)).isNull()
        var reads = 0
        RecentMediaRollLaw.landing(30_000, 12_345L) { rank -> reads += 1; 30_000L - rank }
        assertThat(reads).isAtMost(15)
    }

    @Test
    fun `une seule vidéo joue, quitter la tuile ou la colonne unique l'arrête`() {
        val playing = RecentMediaInlinePlayback().toggled("v:1")
        assertThat(playing.isPlaying("v:1")).isTrue()
        assertThat(playing.toggled("v:1").isPlaying("v:1")).isFalse()
        assertThat(playing.toggled("v:2").isPlaying("v:1")).isFalse()
        assertThat(playing.left("v:2")).isEqualTo(playing)
        assertThat(playing.left("v:1").current).isNull()
        assertThat(playing.atColumns(1)).isEqualTo(playing)
        assertThat(playing.atColumns(2).current).isNull()
        assertThat(RecentMediaDensity.servesVideoControls(1, isVideo = true)).isTrue()
        assertThat(RecentMediaDensity.servesVideoControls(2, isVideo = true)).isFalse()
    }

    @Test
    fun `un saut de lecture reste dans la vidéo`() {
        assertThat(RecentMediaInlinePlayback.seek(4_000, -10_000, 60_000)).isEqualTo(0)
        assertThat(RecentMediaInlinePlayback.seek(55_000, 10_000, 60_000)).isEqualTo(60_000)
        assertThat(RecentMediaInlinePlayback.seek(55_000, 10_000, 0)).isEqualTo(65_000)
    }

    @Test
    fun `la fenêtre de vignettes ne lit que les rangs autour du sien`() {
        val read = mutableListOf<Int>()
        val media = object : AbstractList<Int>() {
            override val size = 30_000
            override fun get(index: Int): Int = index.also(read::add)
        }
        assertThat(RecentMediaCachingWindow.around(100, media, 4)).isEqualTo((92 until 120).toList())
        assertThat(read.toSet()).hasSize(28)
        assertThat(RecentMediaCachingWindow.around(-1, media, 4)).isEmpty()
    }
}
