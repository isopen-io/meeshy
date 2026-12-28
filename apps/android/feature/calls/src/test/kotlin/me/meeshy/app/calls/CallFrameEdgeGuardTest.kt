package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * #24325 · iOS `CallFrameEdgeGuardTests` (#24304) — les petits cadres d'un appel n'ont aucun contour, seulement l'ombre
 * de leur bordure : « Vous » (sonnerie et duo), les tuiles de groupe, la vignette réduite et son incrustation, l'aperçu
 * de la bannière.
 */
class CallFrameEdgeGuardTest {
    private val commentLine = Regex("""^\s*(//|\*|/\*)""")

    private fun calls(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/kotlin/me/meeshy/app/calls") }
        .first { File(it, "CallGroupTile.kt").isFile }

    private fun code(name: String): String =
        File(calls(), name).readLines().filterNot { commentLine.containsMatchIn(it) }.joinToString("\n")

    private val frames = listOf("CallSelfTile.kt", "CallGroupTile.kt", "CallVignette.kt", "IncomingVideoParts.kt")

    @Test
    fun `no small call frame draws an outline`() {
        frames.forEach { name ->
            assertWithMessage(name).that(code(name)).doesNotContain(".border(")
        }
    }

    @Test
    fun `every small call frame stands out by the same shadow of its edge`() {
        (frames + "CallInAppBanner.kt").forEach { name ->
            assertWithMessage(name).that(code(name)).contains(".callFrameEdgeShadow(")
        }
        assertThat(code("CallFrameEdge.kt")).contains("shadow(elevation = elevation, shape = shape, clip = false)")
    }
}
