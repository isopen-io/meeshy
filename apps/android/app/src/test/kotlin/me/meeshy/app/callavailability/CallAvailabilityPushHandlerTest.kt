package me.meeshy.app.callavailability

import com.google.common.truth.Truth.assertThat
import me.meeshy.app.push.IncomingPush
import me.meeshy.sdk.model.callavailability.CallAvailabilityContract
import org.junit.Test

/**
 * Le push « dispo pour un appel » (#18743) : app ouverte, ni la pose ni la fin ne font de bannière (la socket a parlé) ;
 * la fin retire le statut de la personne nommée, app ouverte ou fermée, et — app ouverte — la bannière déjà livrée de la
 * pose ; app fermée, sa propre bannière la REMPLACE sous le même index. Tout autre push passe son chemin.
 */
class CallAvailabilityPushHandlerTest {
    private val awa = "64b7f0c2a1b2c3d4e5f60718"
    private val cleared = mutableListOf<String>()
    private val retired = mutableListOf<Int>()

    private fun handler(open: Boolean) = CallAvailabilityPushHandler({ cleared += it }, { retired += it }) { open }

    private fun push(vararg pairs: Pair<String, String>) = IncomingPush.of(mapOf(*pairs))

    @Test
    fun `app ouverte, la pose est avalee et ne retire rien`() {
        assertThat(handler(open = true).handle(push("type" to "call_availability", "userId" to awa))).isTrue()
        assertThat(cleared).isEmpty()
        assertThat(retired).isEmpty()
    }

    @Test
    fun `app fermee, la pose part en banniere servie`() {
        assertThat(handler(open = false).handle(push("type" to "call_availability", "userId" to awa))).isFalse()
    }

    @Test
    fun `app ouverte, la fin retire le statut et la banniere livree de la meme personne`() {
        assertThat(handler(open = true).handle(push("type" to "call_availability_ended", "userId" to awa))).isTrue()
        assertThat(cleared).containsExactly(awa)
        assertThat(retired).containsExactly(CallAvailabilityContract.bannerKeyOf(awa).hashCode())
    }

    @Test
    fun `app fermee, la fin retire le statut et laisse sa banniere remplacer la pose`() {
        assertThat(handler(open = false).handle(push("type" to "call_availability_ended", "userId" to awa))).isFalse()
        assertThat(cleared).containsExactly(awa)
        assertThat(retired).isEmpty()
    }

    @Test
    fun `un autre push n'est pas touche`() {
        assertThat(handler(open = true).handle(push("type" to "circle_signal", "userId" to awa))).isFalse()
        assertThat(cleared).isEmpty()
        assertThat(retired).isEmpty()
    }
}
