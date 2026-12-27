package me.meeshy.sdk.model.presence

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Le journal des épiages de la session (#26295) : ce qui ouvre une ligne, ce qui la ferme, ce qui l'efface. */
class PeekingJournalTest {

    private fun started(user: String = "awa", conversation: String = "c1") = PeekingEvent.Started(PeekingChange(user, conversation))

    private fun stopped(user: String = "awa", conversation: String = "c1") = PeekingEvent.Stopped(PeekingChange(user, conversation))

    private fun session(vararg steps: Pair<Long, PeekingEvent>, from: PeekingSession = PeekingSession()) =
        steps.fold(from) { session, (at, event) -> session.applying(event, "me", at) }

    private fun PeekingSession.lines(conversation: String = "c1") =
        journal.episodesIn(conversation).map { Triple(it.userId, it.startedAtMillis, it.endedAtMillis) }

    @Test
    fun `un epieur qui parait ouvre un epiage, qui disparait le ferme, le plus recent d'abord`() {
        val after = session(1L to started(), 2L to stopped(), 5L to started())

        assertThat(after.lines()).containsExactly(Triple("awa", 5L, null), Triple("awa", 1L, 2L)).inOrder()
        assertThat(after.journal.episodesIn("c1").map { it.id }).containsNoDuplicates()
    }

    @Test
    fun `un renouvellement ne cree rien et ne deplace pas le debut`() {
        val once = session(1L to started())
        val again = session(
            10_001L to started(),
            10_002L to PeekingEvent.Snapshot(PeekingSnapshot("c1", listOf("awa"))),
            from = once,
        )

        assertThat(again.journal).isEqualTo(once.journal)
    }

    @Test
    fun `ouvrir vraiment la conversation ferme l'epiage a cet instant`() {
        assertThat(session(1L to started(), 7L to PeekingEvent.Opened("c1", setOf("awa"))).lines())
            .containsExactly(Triple("awa", 1L, 7L))
    }

    @Test
    fun `je ne figure jamais dans mon journal`() {
        assertThat(session(1L to started("me")).journal).isEqualTo(PeekingJournal())
    }

    @Test
    fun `un groupe garde un epiage par personne`() {
        val after = session(1L to started("awa"), 2L to started("kofi"), 3L to stopped("awa"))

        assertThat(after.lines()).containsExactly(Triple("kofi", 2L, null), Triple("awa", 1L, 3L)).inOrder()
    }

    @Test
    fun `notre coupure ferme l'epiage, une reannonce dans les 45 secondes le rouvre sur la meme ligne`() {
        val cut = session(1_000L to started(), 5_000L to PeekingEvent.LinkLost)
        assertThat(cut.lines()).containsExactly(Triple("awa", 1_000L, 5_000L))
        assertThat(cut.ledger).isEqualTo(PeekingLedger())

        val back = session(50_000L to started(), from = cut)
        assertThat(back.lines()).containsExactly(Triple("awa", 1_000L, null))
        assertThat(back.journal.episodesIn("c1").single().id).isEqualTo(cut.journal.episodesIn("c1").single().id)
    }

    @Test
    fun `au-dela des 45 secondes, c'est un nouvel epiage`() {
        val back = session(1_000L to started(), 5_000L to PeekingEvent.LinkLost, 50_001L to started())

        assertThat(back.lines()).containsExactly(Triple("awa", 50_001L, null), Triple("awa", 1_000L, 5_000L)).inOrder()
    }

    @Test
    fun `un arret DIT ne se rouvre pas, meme aussitot ni apres une coupure`() {
        val back = session(1L to started(), 2L to stopped(), 3L to PeekingEvent.LinkLost, 4L to started())

        assertThat(back.lines()).containsExactly(Triple("awa", 4L, null), Triple("awa", 1L, 2L)).inOrder()
    }

    @Test
    fun `une seconde annonce de la meme coupure ne repousse pas l'heure de fin`() {
        val after = session(1L to started(), 2L to PeekingEvent.LinkLost, 9L to PeekingEvent.LinkLost)

        assertThat(after.lines()).containsExactly(Triple("awa", 1L, 2L))
    }

    @Test
    fun `quitter le compte efface tout, l'epiage en cours compris`() {
        assertThat(session(1L to started(), 2L to started("kofi", "c2"), 3L to PeekingEvent.AccountLeft)).isEqualTo(PeekingSession())
    }

    @Test
    fun `une horloge qui recule ne ferme jamais avant le debut`() {
        assertThat(session(100L to started(), 40L to stopped()).lines()).containsExactly(Triple("awa", 100L, 100L))
    }

    @Test
    fun `une conversation garde 50 epiages, et celui qui dure n'est pas oublie`() {
        val steps = listOf(0L to started("kofi")) + (1L..60L).flatMap { listOf(it * 2 to started(), it * 2 + 1 to stopped()) }
        val lines = session(*steps.toTypedArray()).lines()

        assertThat(lines).hasSize(50)
        assertThat(lines.first()).isEqualTo(Triple("awa", 120L, 121L))
        assertThat(lines.last()).isEqualTo(Triple("kofi", 0L, null))
    }

    @Test
    fun `la session garde 200 conversations, la plus anciennement touchee part d'abord`() {
        val steps = listOf(0L to started(conversation = "live")) +
            (1L..200L).flatMap { listOf(it to started(conversation = "c$it"), it to stopped(conversation = "c$it")) }
        val journal = session(*steps.toTypedArray()).journal

        assertThat(journal.episodesByConversation).hasSize(200)
        assertThat(journal.episodesIn("live")).hasSize(1)
        assertThat(journal.episodesIn("c1")).isEmpty()
        assertThat(journal.episodesIn("c2")).hasSize(1)
    }
}
