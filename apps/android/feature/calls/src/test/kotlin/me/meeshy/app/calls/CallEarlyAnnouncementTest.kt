package me.meeshy.app.calls

import android.content.Context
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import java.io.File
import me.meeshy.sdk.model.call.CallPlaque
import me.meeshy.sdk.model.call.CallPlaqueKind
import me.meeshy.sdk.model.call.CallPlaqueQueue
import me.meeshy.sdk.model.call.CallState
import me.meeshy.sdk.model.call.CallVideoFallback
import org.junit.Test

/** #25690 — une annonce née avant la connexion (caméra refusée) est VUE pendant la sonnerie sortante et la connexion. */
class CallEarlyAnnouncementTest {

    private val commentLine = Regex("""^\s*(//|\*|/\*)""")

    private fun code(name: String): String = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/kotlin/me/meeshy/app/calls/$name") }
        .first { it.isFile }
        .readLines().filterNot { commentLine.containsMatchIn(it) }.joinToString("\n")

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

    /** Le cas du critère de fin : appel vidéo, caméra refusée — l'appel part en audio et l'annonce naît AVANT la connexion. */
    @Test
    fun `a refused camera at the start of a video call is on show through the ring and the connection, still opening the Settings`() {
        val toasts = CallToastBus(object : CallClock {
            override fun nowMs(): Long = 0L
        })
        val context: Context = mockk(relaxed = true) { every { getString(any()) } returns "Camera: access denied" }
        val session = CallSessionInfo(callId = "call-1", config = CallConfig.EMPTY)

        toasts.onTransition(CallState.Idle, CallState.Ringing(isOutgoing = true), session)
        AndroidCallVideoFallbackAnnouncer(context, toasts, mockk(relaxed = true)).announce(CallVideoFallback.CameraPermissionDenied)
        toasts.onTransition(CallState.Ringing(isOutgoing = true), CallState.Connecting, session)

        val shown = toasts.plaques.value.current
        assertThat(showsEarlyAnnouncement(CallStatus.OUTGOING_RINGING, showsConnectedLayout = false, isEnded = false)).isTrue()
        assertThat(showsEarlyAnnouncement(CallStatus.CONNECTING, showsConnectedLayout = false, isEnded = false)).isTrue()
        assertThat(shown?.text).isEqualTo("Camera: access denied")
        assertThat(toasts.isTappable(shown!!.id)).isTrue()
    }

    /** La file se lit DANS l'hôte, composé seulement avant la connexion : l'écran d'appel entier ne se recompose pas à chaque plaque. */
    @Test
    fun `the call screen draws the early announcement, which alone reads the bus queue`() {
        val screen = code("CallScreen.kt")
        assertThat(screen).contains("CallEarlyAnnouncement(")
        assertThat(screen).doesNotContain("toasts.plaques")
        assertThat(code("CallEarlyAnnouncement.kt")).contains("toasts.plaques.collectAsStateWithLifecycle()")
    }

    /**
     * iOS montre cette annonce par `FeedbackToastOverlay` — `.overlay(alignment: .top)` : en HAUT. Au pied de l'écran,
     * elle couvrirait le bouton Raccrocher de la sonnerie et de la connexion.
     */
    @Test
    fun `the early announcement sits at the top, never over the hang-up button at the foot of the screen`() {
        val screen = code("CallScreen.kt")
        val site = screen.substring(screen.indexOf("CallEarlyAnnouncement("))
        val call = site.substring(0, site.indexOf("\n                )"))

        assertThat(call).contains("Alignment.TopCenter")
        assertThat(call).doesNotContain("Alignment.Bottom")
    }

    /** Le verre de l'appel (celui de la pilule, voile compris), jamais un voile noir écrit à la main. */
    @Test
    fun `the early announcement wears the call glass`() {
        val host = code("CallEarlyAnnouncement.kt")

        assertThat(host).contains("CallControlsGlass(")
        assertThat(host).doesNotContain("Color.Black")
    }

    /**
     * #24230 — au-dessus d'un mode (Effets, Montage), sans pilule, la question d'accord se montre en haut même quand une
     * annonce la précède dans la file : l'annonce, jamais dessinée, ne partirait jamais, et la question resterait cachée.
     */
    @Test
    fun `over a mode the question behind an announcement shows, the announcement does not`() {
        val question = CallPlaque("recording.consent", "Karim wants to record the call", CallPlaqueKind.Request("Accept", "Decline"))
        val behind = CallPlaqueQueue().enqueuing(CallPlaque("a", "Mic muted")).enqueuing(question)

        assertThat(earlyAnnouncementPlaque(behind, onlyQuestions = true)).isEqualTo(question)
        assertThat(earlyAnnouncementPlaque(behind, onlyQuestions = false)?.id).isEqualTo("a")
        assertThat(earlyAnnouncementPlaque(CallPlaqueQueue().enqueuing(CallPlaque("a", "Mic muted")), onlyQuestions = true)).isNull()
    }

    /** La pilule rangée revient pour une question qui attend, montrée ou derrière une annonce ; jamais en PiP ni sous un mode. */
    @Test
    fun `a waiting question brings the pill back, even behind an announcement, never in PiP or over a mode`() {
        val question = CallPlaque("recording.consent", "Karim wants to record the call", CallPlaqueKind.Request("Accept", "Decline"))
        val behind = CallPlaqueQueue().enqueuing(CallPlaque("a", "Mic muted")).enqueuing(question)

        assertThat(questionHoldsThePill(behind, inPip = false, freesTheScreen = false)).isTrue()
        assertThat(questionHoldsThePill(behind, inPip = true, freesTheScreen = false)).isFalse()
        assertThat(questionHoldsThePill(behind, inPip = false, freesTheScreen = true)).isFalse()
        val waitOnly = CallPlaqueQueue().enqueuing(CallPlaque("w", "Waiting", CallPlaqueKind.Waiting("Cancel")))
        assertThat(questionHoldsThePill(waitOnly, inPip = false, freesTheScreen = false)).isFalse()
    }
}
