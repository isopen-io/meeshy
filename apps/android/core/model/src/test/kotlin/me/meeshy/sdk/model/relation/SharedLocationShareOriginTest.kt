package me.meeshy.sdk.model.relation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.push.PushPayload
import me.meeshy.sdk.model.push.PushTapDestination
import org.junit.Test

/**
 * LA PRÉCISION PRÉSÉLECTIONNÉE SELON L'ORIGINE DU PARTAGE (#24087, miroir de `preselectedSharedLocationPrecision`) :
 * répondre à une demande de position ouvre la feuille sur l'exact, un partage spontané garde la ville.
 */
class SharedLocationShareOriginTest {

    private val t0 = 1_800_000_000_000L

    @Test
    fun `repondre a une demande preselectionne la position exacte`() {
        assertThat(SharedLocationShareOrigin.REQUEST.preselectedPrecision).isEqualTo(SharedLocationPrecision.EXACT)
    }

    @Test
    fun `un partage spontane garde la ville`() {
        assertThat(SharedLocationShareOrigin.SPONTANEOUS.preselectedPrecision).isEqualTo(SharedLocationPrecision.CITY)
    }

    @Test
    fun `la notification d une demande ouvre la fiche du demandeur`() {
        listOf("location_ask", "location_share_requested").forEach { type ->
            assertThat(PushTapDestination.resolve(PushPayload(type = type, senderId = "u-ada")))
                .isEqualTo(PushTapDestination.Profile("u-ada"))
        }
    }

    @Test
    fun `sans demande touchee l origine est spontanee`() {
        val inbox = PositionRequestInbox()
        assertThat(inbox.originFor("u-ada", t0)).isEqualTo(SharedLocationShareOrigin.SPONTANEOUS)
        assertThat(inbox.takeOpening("u-ada", t0)).isFalse()
    }

    @Test
    fun `une demande touchee vaut pour son demandeur seul`() {
        val inbox = PositionRequestInbox()
        inbox.noteTapped(type = "location_share_requested", senderId = "U-Ada", nowMs = t0)
        assertThat(inbox.originFor("u-ada", t0)).isEqualTo(SharedLocationShareOrigin.REQUEST)
        assertThat(inbox.originFor("u-bob", t0)).isEqualTo(SharedLocationShareOrigin.SPONTANEOUS)
    }

    @Test
    fun `un autre type ou un expediteur absent ne note rien`() {
        val inbox = PositionRequestInbox()
        inbox.noteTapped(type = "location_share_started", senderId = "u-ada", nowMs = t0)
        inbox.noteTapped(type = "location_ask_answered", senderId = "u-ada", nowMs = t0)
        inbox.noteTapped(type = "location_ask", senderId = null, nowMs = t0)
        inbox.noteTapped(type = null, senderId = "u-ada", nowMs = t0)
        assertThat(inbox.originFor("u-ada", t0)).isEqualTo(SharedLocationShareOrigin.SPONTANEOUS)
    }

    @Test
    fun `la feuille s ouvre d elle-meme une fois par demande`() {
        val inbox = PositionRequestInbox()
        inbox.noteTapped(type = "location_ask", senderId = "u-ada", nowMs = t0)
        assertThat(inbox.takeOpening("u-ada", t0)).isTrue()
        assertThat(inbox.takeOpening("u-ada", t0)).isFalse()
        assertThat(inbox.originFor("u-ada", t0)).isEqualTo(SharedLocationShareOrigin.REQUEST)
    }

    @Test
    fun `passe la fenetre de la demande l origine redevient spontanee`() {
        val inbox = PositionRequestInbox()
        inbox.noteTapped(type = "location_ask", senderId = "u-ada", nowMs = t0)
        val later = t0 + PositionRequestInbox.WINDOW_MS + 1
        assertThat(inbox.originFor("u-ada", later)).isEqualTo(SharedLocationShareOrigin.SPONTANEOUS)
        assertThat(inbox.takeOpening("u-ada", later)).isFalse()
    }
}
