package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.composer.RecentMediaFilter
import me.meeshy.sdk.model.composer.RecentMediaSearchMatch
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Toute la pellicule, sans plafond, et ce qu'une recherche en garde (#25161). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class RecentMediaRollTest {
    private val rows = (0 until 500).map { rank ->
        RecentMediaRow(
            rowId = rank.toLong(), isVideo = rank % 5 == 0, dateAdded = 10_000L - rank, isFavorite = rank == 7,
            album = if (rank < 3) "Vacances" else "Camera",
        )
    }
    private val roll = RecentMediaRoll(rows)

    @Test
    fun `la pellicule dépasse la tête de quarante, chaque média avec son adresse`() {
        assertThat(roll).hasSize(500)
        assertThat(roll[499].id).isEqualTo("i:499")
        assertThat(roll[5].id).isEqualTo("v:5")
        assertThat(roll[5].uri.toString()).endsWith("video/media/5")
        assertThat(roll.albums).containsExactly("Vacances", "Camera").inOrder()
    }

    @Test
    fun `un filtre et un album restreignent, une période garde tout et sait où sauter`() {
        fun view(match: RecentMediaSearchMatch?) = RecentMediaGalleryView(roll, match)
        assertThat(view(RecentMediaSearchMatch.Filter(RecentMediaFilter.VIDEOS)).roll).hasSize(100)
        assertThat(view(RecentMediaSearchMatch.Filter(RecentMediaFilter.FAVORITES)).roll.single().id).isEqualTo("i:7")
        assertThat(view(RecentMediaSearchMatch.Album("Vacances")).roll).hasSize(3)
        val period = view(RecentMediaSearchMatch.Period(0, 9_900))
        assertThat(period.roll).hasSize(500)
        assertThat(period.scope).isEqualTo(view(null).scope)
        assertThat(period.roll.landing(9_900)).isEqualTo(101)
    }

    @Test
    fun `une pellicule relue à l'identique ne change rien`() {
        assertThat(RecentMediaRoll(rows.toList())).isEqualTo(roll)
        assertThat(RecentMediaRoll(rows.take(40), isWhole = false)).isNotEqualTo(roll)
    }
}
