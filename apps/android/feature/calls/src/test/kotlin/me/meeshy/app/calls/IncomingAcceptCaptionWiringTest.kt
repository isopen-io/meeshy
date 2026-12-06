package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/** #22292 — l'écran entrant tire la légende du bouton vert de la loi (`IncomingCallLayout.acceptCaption`), comme iOS. */
class IncomingAcceptCaptionWiringTest {

    @Test
    fun `la legende de Repondre vient de la loi de la disposition, pas d'une chaine fixe`() {
        val screen = generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "src/main/kotlin/me/meeshy/app/calls/IncomingCallScreen.kt") }
            .first { it.isFile }
            .readText()

        assertThat(screen).contains("layout.acceptCaption")
        assertThat(screen).contains("IncomingAcceptCaption.Accept -> R.string.call_action_accept")
    }
}
