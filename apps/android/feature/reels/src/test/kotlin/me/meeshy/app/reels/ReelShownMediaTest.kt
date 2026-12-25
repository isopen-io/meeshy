package me.meeshy.app.reels

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.PublicationKeepMedia
import me.meeshy.sdk.model.PublicationKernelKeep
import org.junit.Test

/** #24654 — « ce média » d'un réel à plusieurs images est la page de son carrousel, chaque réel gardant la sienne. */
class ReelShownMediaTest {
    private fun keep(id: String) = PublicationKernelKeep(id, listOf("a", "b", "c").map { PublicationKeepMedia(id = it, url = "https://cdn.test/$it") })

    @Test
    fun `the page on screen is this media, reel by reel`() {
        val shown = ReelShownMedia()
        shown.note("r1", "b")
        shown.note("r2", "c")
        shown.note("r1", null)

        assertThat(shown.choosing(keep("r1")).shownPosition).isEqualTo(2)
        assertThat(shown.choosing(keep("r2")).shownPosition).isEqualTo(3)
        assertThat(shown.choosing(keep("r3")).asksFirst).isFalse()
    }

    @Test
    fun `a page that is not one of its files leaves what the reel already shows`() {
        val shown = ReelShownMedia().apply { note("r1", "autre") }
        assertThat(shown.choosing(keep("r1").showing("a")).shownPosition).isEqualTo(1)
    }
}
