package me.meeshy.app.chat.export

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.imagine.CardMediaPlace
import me.meeshy.sdk.model.imagine.ImagerFacet
import me.meeshy.sdk.model.imagine.ImagerFacts
import me.meeshy.sdk.model.imagine.ImagerSection
import org.junit.Test

/** #25967 — où l'atelier s'ouvre, et ce qu'une section rend quand on y revient. */
class ImagerNavigationTest {

    private val rich = ImagerFacts(quote = true, names = true, visuals = 2, framable = 2, link = true)
    private val bare = ImagerFacts(names = true)

    @Test
    fun `the workshop opens on the models`() {
        assertThat(ImagerNavigation().shown(rich)).isEqualTo(ImagerFacet.MODELS)
    }

    @Test
    fun `a section opened for the first time shows its first facet, then the last one used there`() {
        val visited = ImagerNavigation().entered(ImagerSection.MEDIA, rich)
        assertThat(visited.shown(rich)).isEqualTo(ImagerFacet.MEDIA_PLACE)

        val back = visited.opened(ImagerFacet.PICK).entered(ImagerSection.FORMAT, rich).entered(ImagerSection.MEDIA, rich)
        assertThat(back.shown(rich)).isEqualTo(ImagerFacet.PICK)
    }

    @Test
    fun `a facet that is no longer offered gives way to the first of its section`() {
        val framed = ImagerNavigation().opened(ImagerFacet.PICK)
        val single = rich.copy(visuals = 1, framable = 1, mediaPlace = CardMediaPlace.BACKDROP)

        assertThat(framed.shown(single)).isEqualTo(ImagerFacet.MEDIA_PLACE)
        assertThat(framed.opened(ImagerFacet.PALETTE).entered(ImagerSection.MEDIA, single).shown(single)).isEqualTo(ImagerFacet.MEDIA_PLACE)
    }

    @Test
    fun `a section that vanished gives way to the models, and comes back where it was`() {
        val onLink = ImagerNavigation().opened(ImagerFacet.LINK_PLACE)

        assertThat(onLink.shown(bare)).isEqualTo(ImagerFacet.MODELS)
        assertThat(onLink.shown(rich)).isEqualTo(ImagerFacet.LINK_PLACE)
    }
}
