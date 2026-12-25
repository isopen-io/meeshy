package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CaptureShieldScopeTest {

    @Test
    fun `none shields nothing and all shields everything`() {
        assertThat(CaptureShieldScope.None.shields("a")).isFalse()
        assertThat(CaptureShieldScope.None.shields(null)).isFalse()
        assertThat(CaptureShieldScope.All.shields("a")).isTrue()
        assertThat(CaptureShieldScope.All.shields(null)).isTrue()
    }

    @Test
    fun `all except is closed by default - unknown or anonymous pieces are shielded`() {
        val scope = CaptureShieldScope.allExcept(setOf("free"))
        assertThat(scope.shields("free")).isFalse()
        assertThat(scope.shields("other")).isTrue()
        assertThat(scope.shields(null)).isTrue()
    }

    @Test
    fun `scope is decided per piece of the message that carries it`() {
        val ordinary = MessageExitOffer.Unrestricted
        val viewOnce = MessageExitOffer(ContentExitLaw.ViewOnce, holdsBlur = false, isEncrypted = false)
        val flame = MessageExitOffer(ContentExitLaw.AfterReadFlame, holdsBlur = false, isEncrypted = false)
        val messages = listOf(ordinary to listOf("p1"), viewOnce to listOf("p2"), flame to listOf("p3"))
        val closed = MessageExitOffer.captureShieldScope(messages)
        assertThat(closed.shields("p1")).isFalse()
        assertThat(closed.shields("p2")).isTrue()
        assertThat(closed.shields("p3")).isTrue()
        val announcing = MessageExitOffer.captureShieldScope(messages, surfaceAnnounces = true)
        assertThat(announcing.shields("p3")).isTrue() // #18831 : noire même sur une surface qui annonce
        assertThat(announcing.shields("p2")).isTrue()
        assertThat(announcing.shields("p1")).isFalse()
    }

    @Test
    fun `a piece carried twice follows its most protected copy (#26446)`() {
        val viewOnce = MessageExitOffer(ContentExitLaw.ViewOnce, holdsBlur = false, isEncrypted = false)
        val copies = listOf(MessageExitOffer.Unrestricted to listOf("twin", "own"), viewOnce to listOf("twin"))
        listOf(copies, copies.reversed()).forEach { messages ->
            val scope = MessageExitOffer.captureShieldScope(messages, surfaceAnnounces = true)
            assertThat(scope.shields("twin")).isTrue()
            assertThat(scope.shields("own")).isFalse()
            assertThat(MessageExitOffer.savablePieceIds(messages)).containsExactly("own")
        }
    }

    @Test
    fun `a blurred message leaves every capture black but declares nothing (#18831)`() {
        val blurred = MessageExitOffer(ContentExitLaw.Ordinary, holdsBlur = true, isEncrypted = false)
        assertThat(blurred.capture).isEqualTo(ContentExitLaw.CaptureVerdict.BLOCKED)
        assertThat(blurred.capture.shieldsCapture(surfaceAnnounces = true)).isTrue()
        assertThat(blurred.law.capture.isDeclared).isFalse()
        assertThat(MessageExitOffer.captureShieldScope(listOf(blurred to listOf("p"))).shields("p")).isTrue()
    }
}
