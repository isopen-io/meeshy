package me.meeshy.sdk.model.push

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #21303 : le toucher d'une bannière ouvre le compte qu'elle nomme, jamais sa conversation dans la session d'un autre. */
class PushAccountRouteTest {

    private fun resolve(recipient: String?, active: String?, saved: Set<String> = setOf("a", "b"), kept: Set<String> = setOf("b")) =
        PushAccountRoute.resolve(recipientUserId = recipient, activeUserId = active, savedAccountIds = saved, keepsSession = { it in kept })

    @Test
    fun `la banniere du compte actif ouvre sa destination comme avant`() {
        assertThat(resolve(recipient = "a", active = "a")).isEqualTo(PushAccountRoute.Active)
    }

    @Test
    fun `une banniere qui ne nomme personne garde le chemin d'avant`() {
        assertThat(resolve(recipient = null, active = "a")).isEqualTo(PushAccountRoute.Active)
    }

    @Test
    fun `un autre compte qui garde sa session est repris sans mot de passe`() {
        assertThat(resolve(recipient = "b", active = "a")).isEqualTo(PushAccountRoute.Kept("b"))
    }

    @Test
    fun `un compte enregistre sans session ouvre sa connexion`() {
        assertThat(resolve(recipient = "b", active = "a", kept = emptySet())).isEqualTo(PushAccountRoute.SignedOut("b"))
    }

    @Test
    fun `un compte que l'appareil ne connait pas n'ouvre rien`() {
        assertThat(resolve(recipient = "x", active = "a")).isEqualTo(PushAccountRoute.Unknown)
    }

    @Test
    fun `sans compte actif, un compte garde est repris`() {
        assertThat(resolve(recipient = "b", active = null)).isEqualTo(PushAccountRoute.Kept("b"))
    }

    @Test
    fun `seuls les comptes repris ou a reconnecter quittent la session active`() {
        assertThat(PushAccountRoute.Active.leavesActiveSession).isFalse()
        assertThat(PushAccountRoute.Unknown.leavesActiveSession).isFalse()
        assertThat(PushAccountRoute.Kept("b").leavesActiveSession).isTrue()
        assertThat(PushAccountRoute.SignedOut("b").leavesActiveSession).isTrue()
    }
}
