package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import org.junit.Test

/** #26551 — la feuille dit que seule la pièce est gardée, avec les mots du web (`kernel.kept.goes.pieceOnly`), dans chaque langue. */
class KernelPieceOnlyWordsTest {

    @Test
    fun `only the piece is kept, said in the seven languages`() {
        val said = KernelWrittenWords.folders.associateWith { KernelWrittenWords.of("feature/kernel", it, "kernel_kept_goes_pieceOnly").single() }

        assertThat(said).containsExactly(
            "values", "Only the attachment, not the message.",
            "values-fr", "Seulement la pièce, pas le message.",
            "values-de", "Nur der Anhang, nicht die Nachricht.",
            "values-es", "Solo el archivo adjunto, no el mensaje.",
            "values-it", "Solo l’allegato, non il messaggio.",
            "values-pt", "Só o anexo, não a mensagem.",
            "values-ar", "المرفق فقط، وليس الرسالة.",
        )
    }
}
