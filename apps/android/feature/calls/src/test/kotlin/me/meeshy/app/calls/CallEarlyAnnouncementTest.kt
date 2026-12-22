package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/** #25690 — une annonce née avant la connexion (caméra refusée) est VUE pendant la sonnerie sortante et la connexion. */
class CallEarlyAnnouncementTest {

    @Test
    fun `the announcement shows during the outgoing ring and the connection`() {
        assertThat(showsEarlyAnnouncement(CallStatus.OUTGOING_RINGING, showsConnectedLayout = false, isEnded = false)).isTrue()
        assertThat(showsEarlyAnnouncement(CallStatus.CONNECTING, showsConnectedLayout = false, isEnded = false)).isTrue()
    }

    @Test
    fun `the pill takes over once the connected layout shows, and the ended or incoming screens keep their own`() {
        assertThat(showsEarlyAnnouncement(CallStatus.CONNECTED, showsConnectedLayout = true, isEnded = false)).isFalse()
        assertThat(showsEarlyAnnouncement(CallStatus.CONNECTING, showsConnectedLayout = true, isEnded = false)).isFalse()
        assertThat(showsEarlyAnnouncement(CallStatus.INCOMING, showsConnectedLayout = false, isEnded = false)).isFalse()
        assertThat(showsEarlyAnnouncement(CallStatus.IDLE, showsConnectedLayout = false, isEnded = false)).isFalse()
        assertThat(showsEarlyAnnouncement(CallStatus.CONNECTING, showsConnectedLayout = false, isEnded = true)).isFalse()
    }

    @Test
    fun `the call screen draws the early announcement from the bus queue`() {
        val screen = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/kotlin/me/meeshy/app/calls/CallScreen.kt") }
            .first { it.isFile }.readText()
        assertThat(screen).contains("CallEarlyAnnouncement(")
        assertThat(screen).contains("extensions.toasts.plaques")
    }
}
