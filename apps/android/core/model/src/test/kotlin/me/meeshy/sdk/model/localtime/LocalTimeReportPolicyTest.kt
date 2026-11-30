package me.meeshy.sdk.model.localtime

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** Quand l'appareil rapporte son fuseau (#18739) : connecté, lisible, et seulement s'il a changé depuis le dernier envoi RÉUSSI. */
class LocalTimeReportPolicyTest {

    @Test
    fun `le premier fuseau lisible part, le meme ne repart pas, un nouveau repart`() {
        assertThat(LocalTimeReportPolicy.shouldReport(lastAccepted = null, current = "Europe/Paris", signedIn = true)).isTrue()
        assertThat(LocalTimeReportPolicy.shouldReport(lastAccepted = "Europe/Paris", current = "Europe/Paris", signedIn = true)).isFalse()
        assertThat(LocalTimeReportPolicy.shouldReport(lastAccepted = "Europe/Paris", current = "Asia/Tokyo", signedIn = true)).isTrue()
    }

    @Test
    fun `rien hors session ni pour un fuseau illisible`() {
        assertThat(LocalTimeReportPolicy.shouldReport(lastAccepted = null, current = "Europe/Paris", signedIn = false)).isFalse()
        assertThat(LocalTimeReportPolicy.shouldReport(lastAccepted = null, current = null, signedIn = true)).isFalse()
    }

    @Test
    fun `le fuseau de l'appareil se lit canonique, sinon il ne dit rien`() {
        assertThat(LocalTimeReportPolicy.deviceZone("Asia/Tokyo")).isEqualTo("Asia/Tokyo")
        assertThat(LocalTimeReportPolicy.deviceZone("GMT+09:00")).isNull()
        assertThat(LocalTimeReportPolicy.deviceZone(null)).isNull()
    }
}
