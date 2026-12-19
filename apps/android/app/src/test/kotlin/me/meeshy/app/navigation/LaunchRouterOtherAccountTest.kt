package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #21303 : le toucher rejoué après la bascule ouvre sa destination sous le compte qu'il nomme, et sous lui seul. */
@RunWith(RobolectricTestRunner::class)
class LaunchRouterOtherAccountTest {

    private val tap = mapOf("type" to "new_message", "conversationId" to "conv-b", "messageId" to "m1", "recipientUserId" to "b")

    @Test
    fun `le toucher rejoue sous le compte repris ouvre la conversation visee`() {
        assertThat(LaunchRouter.route(LaunchExtras.fromTap(tap), signedInUserId = "b")).isEqualTo(Routes.chat("conv-b", "m1"))
    }

    @Test
    fun `le toucher rejoue sous un autre compte n'ouvre rien`() {
        assertThat(LaunchRouter.route(LaunchExtras.fromTap(tap), signedInUserId = "a")).isNull()
    }

    @Test
    fun `l'indice de route voyage avec le toucher rejoue`() {
        assertThat(LaunchExtras.fromTap(tap + ("route" to "progression")).routeHint).isEqualTo("progression")
    }
}
