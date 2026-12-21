package me.meeshy.app.contacts.circles

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.StatusEntry
import org.junit.Test

/**
 * MOI SUR LA CARTE, iso `UnifiedMapSelfPresenceTests` (iOS, #22230) : les quatre états de l'accès à ma position, la ligne
 * d'état de ma carte de configuration, ce que porte le bas de la carte (ma carte, sa poignée, ou rien), et mon humeur.
 */
class OwnMapSelfPresenceTest {

    @Test
    fun `ma position connue, je suis localisé, quel que soit l'accès`() {
        assertThat(OwnMapAccess.of(granted = false, refused = true, hasPosition = true)).isEqualTo(OwnMapAccess.LOCATED)
    }

    @Test
    fun `accès accordé sans relevé, ma position se cherche`() {
        assertThat(OwnMapAccess.of(granted = true, refused = false, hasPosition = false)).isEqualTo(OwnMapAccess.LOCATING)
    }

    @Test
    fun `accès jamais refusé, on peut le demander`() {
        assertThat(OwnMapAccess.of(granted = false, refused = false, hasPosition = false)).isEqualTo(OwnMapAccess.ASKABLE)
    }

    @Test
    fun `accès refusé, seuls les réglages du système le rendent`() {
        assertThat(OwnMapAccess.of(granted = false, refused = true, hasPosition = false)).isEqualTo(OwnMapAccess.REFUSED)
    }

    @Test
    fun `« Activer ma position » n'est offert que demandable ou refusé`() {
        assertThat(OwnMapAccess.entries.filter { it.offersToEnable }).containsExactly(OwnMapAccess.ASKABLE, OwnMapAccess.REFUSED)
    }

    @Test
    fun `localisé, la ligne dit qui me voit, ou que personne ne me voit`() {
        assertThat(OwnCardStatus.of(OwnMapAccess.LOCATED, viewers = 0)).isEqualTo(OwnCardStatus.Nobody)
        assertThat(OwnCardStatus.of(OwnMapAccess.LOCATED, viewers = 3)).isEqualTo(OwnCardStatus.SeenBy(3))
    }

    @Test
    fun `sans ma position, la ligne dit pourquoi, même si quelqu'un me voit`() {
        assertThat(OwnCardStatus.of(OwnMapAccess.REFUSED, viewers = 2)).isEqualTo(OwnCardStatus.Access(OwnMapAccess.REFUSED))
    }

    @Test
    fun `ouverte d'office, ma carte tient le bas d'une carte vide`() {
        assertThat(OwnSelfBottom.of(folded = false, personHoldsBottom = false, listHoldsBottom = false)).isEqualTo(OwnSelfBottom.CARD)
    }

    @Test
    fun `repliée, elle laisse sa poignée`() {
        assertThat(OwnSelfBottom.of(folded = true, personHoldsBottom = false, listHoldsBottom = false)).isEqualTo(OwnSelfBottom.HANDLE)
    }

    @Test
    fun `une personne choisie ou la liste font céder ma carte sans la replier`() {
        assertThat(OwnSelfBottom.of(folded = false, personHoldsBottom = true, listHoldsBottom = false)).isEqualTo(OwnSelfBottom.NONE)
        assertThat(OwnSelfBottom.of(folded = true, personHoldsBottom = false, listHoldsBottom = true)).isEqualTo(OwnSelfBottom.NONE)
    }

    private val now = 1_800_000_000_000L
    private fun status(user: String, emoji: String, expiresAt: String? = null) =
        StatusEntry(id = "s-$user-$emoji", userId = user, moodEmoji = emoji, expiresAt = expiresAt)

    @Test
    fun `mon humeur est celle de mon statut vivant`() {
        val statuses = listOf(status("u2", "🔥"), status("me1", "😎"))

        assertThat(OwnMood.of(statuses, myId = "me1", nowMillis = now)).isEqualTo("😎")
    }

    @Test
    fun `un statut expiré ou vide ne pose aucune humeur`() {
        val statuses = listOf(status("me1", "😎", expiresAt = "2020-01-01T00:00:00Z"), status("me1", " "))

        assertThat(OwnMood.of(statuses, myId = "me1", nowMillis = now)).isNull()
    }
}
