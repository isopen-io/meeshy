package me.meeshy.app.unwell

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.app.navigation.Routes
import me.meeshy.sdk.model.push.PushPayload
import org.junit.Test

/** Le toucher du signal neutre d'un Sang (#18749) : son direct s'il existe en cache, sinon son profil. */
class CircleSignalTapRouteTest {
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    @Test
    fun `le toucher ouvre le direct en cache`() = runTest {
        assertThat(CircleSignalTapRoute { "c-awa" }.route(awa)).isEqualTo(Routes.chat("c-awa"))
    }

    @Test
    fun `sans direct, ou si le cache echoue, le toucher ouvre le profil`() = runTest {
        assertThat(CircleSignalTapRoute { null }.route(awa)).isEqualTo(Routes.profile(awa))
        assertThat(CircleSignalTapRoute { error("cache") }.route(awa)).isEqualTo(Routes.profile(awa))
    }

    @Test
    fun `seul un circle_signal nomme une personne`() {
        val tap = CircleSignalTapRoute { null }
        assertThat(tap.userOf(PushPayload(type = "circle_signal", userId = awa))).isEqualTo(awa)
        assertThat(tap.userOf(PushPayload(type = "circle_signal_cleared", userId = awa))).isNull()
        assertThat(tap.userOf(PushPayload(type = "new_message", userId = awa))).isNull()
    }
}
