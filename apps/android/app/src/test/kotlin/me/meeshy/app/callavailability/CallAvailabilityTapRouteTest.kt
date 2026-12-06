package me.meeshy.app.callavailability

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.app.navigation.Routes
import me.meeshy.sdk.model.push.PushPayload
import org.junit.Test

/** Le toucher de « Awa est dispo pour un appel » (#18743) : son direct s'il existe en cache, sinon son profil. */
class CallAvailabilityTapRouteTest {
    private val awa = "64b7f0c2a1b2c3d4e5f60718"

    @Test
    fun `le toucher ouvre le direct en cache`() = runTest {
        assertThat(CallAvailabilityTapRoute { "c-awa" }.route(awa)).isEqualTo(Routes.chat("c-awa"))
    }

    @Test
    fun `sans direct, ou si le cache echoue, le toucher ouvre le profil`() = runTest {
        assertThat(CallAvailabilityTapRoute { null }.route(awa)).isEqualTo(Routes.profile(awa))
        assertThat(CallAvailabilityTapRoute { error("cache") }.route(awa)).isEqualTo(Routes.profile(awa))
    }

    @Test
    fun `seule la pose nomme une personne a ouvrir`() {
        val tap = CallAvailabilityTapRoute { null }
        assertThat(tap.userOf(PushPayload(type = "call_availability", userId = awa))).isEqualTo(awa)
        assertThat(tap.userOf(PushPayload(type = "call_availability_ended", userId = awa))).isNull()
        assertThat(tap.userOf(PushPayload(type = "new_message", userId = awa))).isNull()
    }
}
