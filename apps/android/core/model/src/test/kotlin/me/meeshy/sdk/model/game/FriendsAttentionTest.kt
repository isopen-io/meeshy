package me.meeshy.sdk.model.game

import com.google.common.truth.Truth.assertThat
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
    fun `la phrase dite ajoute chaque signal du duo apres les demandes`() {
        val both = FriendsAttention(requests = 2, duoInvitation = true, play = true)
        assertThat(FriendsAttention.None.spoken("Amis", ", invitation", ", a jouer")).isEqualTo("Amis")
        assertThat(both.spoken("Amis, 2", ", invitation", ", a jouer")).isEqualTo("Amis, 2, invitation, a jouer")
        assertThat(both.copy(duoInvitation = false).spoken("Amis, 2", ", invitation", ", a jouer")).isEqualTo("Amis, 2, a jouer")
    }

    @Test
    fun `une flamme d'amitie a tenir se montre sans chiffre quand rien n'attend de reponse`() {
        val due = FriendsAttention.None.copy(streakDue = true)
        assertThat(due.count).isEqualTo(0)
        assertThat(due.showsStreakFlame).isTrue()
        assertThat(FriendsAttention.None.showsStreakFlame).isFalse()
    }

    @Test
    fun `une demande en attente l'emporte sur la flamme a tenir - le chiffre seul`() {
        val pending = FriendsAttention(requests = 1, duoInvitation = false, play = false, streakDue = true)
        assertThat(pending.count).isEqualTo(1)
        assertThat(pending.showsStreakFlame).isFalse()
        assertThat(pending.copy(requests = 0, duoInvitation = true).showsStreakFlame).isFalse()
    }

    @Test
    fun `la phrase dit la flamme a tenir seulement quand elle se montre`() {
        val due = FriendsAttention.None.copy(streakDue = true)
        assertThat(due.spoken("Amis", ", invitation", ", a jouer", ", flamme a tenir")).isEqualTo("Amis, flamme a tenir")
        assertThat(due.copy(requests = 2).spoken("Amis, 2", ", invitation", ", a jouer", ", flamme a tenir")).isEqualTo("Amis, 2")
    }
}
