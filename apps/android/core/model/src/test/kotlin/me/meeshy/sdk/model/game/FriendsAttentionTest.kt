package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.friend.FriendSuggestion
import me.meeshy.sdk.model.relation.CircleSignal
import me.meeshy.sdk.model.relation.CircleSignalCause
import me.meeshy.sdk.model.relation.RelationLevel
import org.junit.Test

/** Miroir des cas de `packages/shared/__tests__/friends/attention.test.ts` (#21586, #21604). */
class FriendsAttentionTest {

    private fun progress(mineDone: Boolean) =
        DuoProgress(mine = 0, partner = 0, common = 0, mineDone = mineDone, partnerDone = false, bothDone = false)

    private fun duo(
        status: DuoBlockStatus = DuoBlockStatus.None,
        role: DuoActor? = null,
        mineDone: Boolean? = null,
    ) = GameDuoBlock(unlocked = true, status = status, weekKey = "2026-W49", role = role, progress = mineDone?.let(::progress))

    private fun law(pendingRequests: Int, duo: GameDuoBlock? = duo(), gameHidden: Boolean = false) =
        FriendsAttention.of(pendingRequests, duo, gameHidden)

    @Test
    fun `sans demande ni duo, rien a porter`() {
        assertThat(law(0)).isEqualTo(FriendsAttention.None)
        assertThat(FriendsAttention.None.count).isEqualTo(0)
    }

    @Test
    fun `les demandes recues se comptent telles quelles`() {
        val attention = law(3)
        assertThat(attention).isEqualTo(FriendsAttention(requests = 3, duoInvitation = false, play = false))
        assertThat(attention.count).isEqualTo(3)
    }

    @Test
    fun `une invitation en duo que JE dois accepter compte pour un, en plus des demandes`() {
        val attention = law(2, duo(DuoBlockStatus.Invited, DuoActor.Invitee))
        assertThat(attention).isEqualTo(FriendsAttention(requests = 2, duoInvitation = true, play = false))
        assertThat(attention.count).isEqualTo(3)
    }

    @Test
    fun `l'invitation que j'ai envoyee n'attend pas ma reponse - elle ne compte pas`() {
        assertThat(law(0, duo(DuoBlockStatus.Invited, DuoActor.Inviter))).isEqualTo(FriendsAttention.None)
    }

    @Test
    fun `un duo en cours dont ma part reste a faire se signale d'une flamme, sans chiffre`() {
        val attention = law(0, duo(DuoBlockStatus.Active, DuoActor.Inviter, mineDone = false))
        assertThat(attention).isEqualTo(FriendsAttention(requests = 0, duoInvitation = false, play = true))
        assertThat(attention.count).isEqualTo(0)
    }

    @Test
    fun `ma part faite, ou un duo clos, ne se signale plus`() {
        assertThat(law(0, duo(DuoBlockStatus.Active, DuoActor.Invitee, mineDone = true)).play).isFalse()
        for (status in listOf(DuoBlockStatus.Completed, DuoBlockStatus.Abandoned, DuoBlockStatus.Expired)) {
            assertThat(law(0, duo(status, DuoActor.Invitee, mineDone = false))).isEqualTo(FriendsAttention.None)
        }
    }

    @Test
    fun `Jeu masque retire le duo, jamais les demandes`() {
        val invited = duo(DuoBlockStatus.Invited, DuoActor.Invitee)
        val active = duo(DuoBlockStatus.Active, DuoActor.Invitee, mineDone = false)
        assertThat(law(4, invited, gameHidden = true)).isEqualTo(FriendsAttention(requests = 4, duoInvitation = false, play = false))
        assertThat(law(0, active, gameHidden = true)).isEqualTo(FriendsAttention.None)
    }

    @Test
    fun `aucun bloc de duo (cache vide, ancien serveur) - les demandes seules`() {
        assertThat(law(1, duo = null)).isEqualTo(FriendsAttention(requests = 1, duoInvitation = false, play = false))
    }

    @Test
    fun `un compte de demandes absurde ne produit jamais un chiffre faux`() {
        assertThat(law(-2).requests).isEqualTo(0)
        assertThat(law(-2, duo = null).requests).isEqualTo(0)
    }

    @Test
    fun `la phrase dite ajoute l'invitation en duo apres les demandes, jamais le duo a jouer`() {
        val both = FriendsAttention(requests = 2, duoInvitation = true, play = true)
        assertThat(FriendsAttention.None.spoken("Amis", ", invitation")).isEqualTo("Amis")
        assertThat(both.spoken("Amis, 2", ", invitation")).isEqualTo("Amis, 2, invitation")
        assertThat(both.copy(duoInvitation = false).spoken("Amis, 2", ", invitation")).isEqualTo("Amis, 2")
    }

    @Test
    fun `la phrase dite finit par les raisons des cercles, dans l'ordre recu`() {
        val waiting = FriendsAttention(requests = 1, duoInvitation = true, play = false)
        assertThat(waiting.spoken("Amis, 1", ", invitation", listOf(", Sang", ", Ami"))).isEqualTo("Amis, 1, invitation, Sang, Ami")
        assertThat(FriendsAttention.None.spoken("Amis", ", invitation", listOf(", Connaissance"))).isEqualTo("Amis, Connaissance")
    }

    @Test
    fun `sans signal de cercle, la pastille de coin ne porte rien, et les signaux ne changent pas le chiffre`() {
        val signals = listOf(CircleSignal(RelationLevel.CLOSE, CircleSignalCause.ELIGIBLE))
        assertThat(FriendsAttention.None.circles).isEmpty()
        assertThat(law(2).circles).isEmpty()
        assertThat(law(2).copy(circles = signals).count).isEqualTo(2)
        assertThat(FriendsAttention.None.copy(circles = signals).count).isEqualTo(0)
    }

    // ── Les nouveaux amis suggérés (#26118) ──────────────────────────────────

    private fun proposed(vararg days: String?): List<FriendSuggestion> =
        days.mapIndexed { index, day -> FriendSuggestion(id = "u$index", suggestedOn = day) }

    private val queue = proposed("2026-12-23", "2026-12-23", "2026-12-22", "2026-12-20", null)

    @Test
    fun `ce qui a ete propose apres le jour vu est nouveau`() {
        assertThat(FriendsAttention.newSuggestionCount(queue, "2026-12-20")).isEqualTo(3)
        assertThat(FriendsAttention.newSuggestionCount(queue, "2026-12-22")).isEqualTo(2)
        assertThat(FriendsAttention.newSuggestionCount(queue, "2026-12-23")).isEqualTo(0)
    }

    @Test
    fun `vue jamais ouverte, seules les plus recentes s'annoncent, et un ancien serveur n'annonce rien`() {
        assertThat(FriendsAttention.newSuggestionCount(queue, null)).isEqualTo(2)
        assertThat(FriendsAttention.newestSuggestionDay(queue)).isEqualTo("2026-12-23")
        assertThat(FriendsAttention.newSuggestionCount(proposed(null, null), null)).isEqualTo(0)
    }

    @Test
    fun `les nouveaux amis suggeres entrent dans le chiffre`() {
        assertThat(FriendsAttention(requests = 1, duoInvitation = true, play = false, newSuggestions = 4).count).isEqualTo(6)
    }
}
