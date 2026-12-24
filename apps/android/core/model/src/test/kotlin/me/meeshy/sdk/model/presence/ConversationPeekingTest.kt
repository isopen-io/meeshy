package me.meeshy.sdk.model.presence

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** 👀 « épie la conversation » (#26259), côté réception : qui épie, où, et ce qui y met fin. */
class ConversationPeekingTest {

    private fun ledger(vararg events: PeekingEvent, me: String? = "me") =
        events.fold(PeekingLedger()) { ledger, event -> ledger.applying(event, me) }

    private fun started(user: String, conversation: String = "c1") = PeekingEvent.Started(PeekingChange(user, conversation))

    private fun stopped(user: String, conversation: String = "c1") = PeekingEvent.Stopped(PeekingChange(user, conversation))

    private fun PeekingLedger.on(conversation: String = "c1") = peekers.usersIn(conversation)

    @Test
    fun `un groupe garde le regard tant qu'il reste un membre qui epie`() {
        val two = ledger(started("u1"), started("u2"))
        assertThat(two.on()).containsExactly("u1", "u2")

        val one = two.applying(stopped("u1"), "me")
        assertThat(one.on()).containsExactly("u2")
        assertThat(one.applying(stopped("u2"), "me").peekers).isEqualTo(ConversationPeekers())
    }

    @Test
    fun `un renouvellement ne change rien a l'etat, donc rien ne se redessine`() {
        val once = ledger(started("u1"))
        assertThat(once.applying(started("u1"), "me").peekers).isEqualTo(once.peekers)
    }

    @Test
    fun `un arret qui nomme un epieur inconnu est ignore`() {
        val before = ledger(started("u1"))
        assertThat(before.applying(stopped("u9"), "me")).isEqualTo(before)
    }

    @Test
    fun `l'instantane remplace la liste de sa conversation, et d'elle seule`() {
        val after = ledger(started("u1"), started("u5", "c2"), PeekingEvent.Snapshot(PeekingSnapshot("c1", listOf("u2", "u3"))))
        assertThat(after.on()).containsExactly("u2", "u3")
        assertThat(after.on("c2")).containsExactly("u5")
    }

    @Test
    fun `je ne me vois jamais epier, ni par une annonce ni par un instantane`() {
        assertThat(ledger(started("me")).peekers).isEqualTo(ConversationPeekers())
        assertThat(ledger(PeekingEvent.Snapshot(PeekingSnapshot("c1", listOf("me", "u1")))).on()).containsExactly("u1")
    }

    @Test
    fun `est dans la conversation l'emporte, quel que soit l'ordre d'arrivee`() {
        val opened = PeekingEvent.Opened("c1", setOf("u1"))
        assertThat(ledger(started("u1"), opened).on()).isEmpty()
        assertThat(ledger(opened, started("u1")).on()).isEmpty()
        assertThat(ledger(opened, PeekingEvent.Snapshot(PeekingSnapshot("c1", listOf("u1", "u2")))).on()).containsExactly("u2")
        assertThat(ledger(opened, started("u1", "c2")).on("c2")).containsExactly("u1")
    }

    @Test
    fun `sorti de la conversation, il peut de nouveau etre vu l'epier`() {
        val after = ledger(PeekingEvent.Opened("c1", setOf("u1")), PeekingEvent.Closed("c1", "u1"), started("u1"))
        assertThat(after.on()).containsExactly("u1")
    }

    @Test
    fun `l'instantane des presents remplace la liste de ceux qui l'ont ouverte`() {
        val after = ledger(
            PeekingEvent.Opened("c1", setOf("u1")),
            PeekingEvent.OpenedSnapshot("c1", setOf("u2")),
            started("u1"),
            started("u2"),
        )
        assertThat(after.on()).containsExactly("u1")
    }

    @Test
    fun `une room quittee ne dit plus qui est dedans, elle ne masque donc plus personne`() {
        val after = ledger(PeekingEvent.Opened("c1", setOf("u1")), started("u2"), PeekingEvent.RoomLeft("c1"), started("u1"))
        assertThat(after.on()).containsExactly("u1", "u2")
    }

    @Test
    fun `la deconnexion efface tout`() {
        assertThat(ledger(started("u1"), PeekingEvent.Opened("c2", setOf("u2")), PeekingEvent.SessionEnded)).isEqualTo(PeekingLedger())
    }

    @Test
    fun `une charge sans compte ou sans conversation n'ajoute rien`() {
        assertThat(ledger(started(""), started("u1", ""), PeekingEvent.Snapshot(PeekingSnapshot("", listOf("u1")))))
            .isEqualTo(PeekingLedger())
    }

    @Test
    fun `les delais sont ceux du contrat`() {
        assertThat(PeekingTiming.RENEW_MS).isEqualTo(10_000L)
        assertThat(PeekingTiming.CLIENT_EXPIRY_MS).isEqualTo(45_000L)
    }
}
