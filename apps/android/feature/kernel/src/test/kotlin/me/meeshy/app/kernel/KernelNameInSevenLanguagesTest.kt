package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * #26175 — le titre de l'écran, la ligne des Réglages et l'onglet du panneau d'ajout disent « Kernel », sans « My », dans
 * chacune des sept langues (miroir de `test_kernelTitleAndTab_sayKernel_inTheSevenLanguages`, iOS).
 */
class KernelNameInSevenLanguagesTest {

    private val folders = listOf("values", "values-fr", "values-de", "values-es", "values-it", "values-pt", "values-ar")
    private val android = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "feature/kernel").isDirectory }

    /** Où le nom se montre : le module, puis la chaîne que son écran affiche. */
    private val shown = listOf(
        "feature/kernel" to "kernel_title",
        "feature/settings" to "kernel_title",
        "sdk-ui" to "composer_drawer_tab_kernel",
    )

    private fun words(module: String, folder: String, name: String): List<String> =
        File(android, "$module/src/main/res/$folder").listFiles { file -> file.extension == "xml" }.orEmpty()
            .flatMap { file -> Regex("""<string name="$name"[^>]*>(.*?)</string>""").findAll(file.readText()).map { it.groupValues[1] } }

    @Test
    fun `the title and the tab say Kernel in the seven languages`() {
        shown.forEach { (module, name) ->
            folders.forEach { folder ->
                assertWithMessage("$module/$folder $name").that(words(module, folder, name)).containsExactly("Kernel")
            }
        }
    }

    @Test
    fun `no language is added without its name here`() {
        val served = File(android, "feature/kernel/src/main/res").list().orEmpty().filter { Regex("values(-[a-z]{2})?").matches(it) }

        assertThat(served).containsExactlyElementsIn(folders)
    }

    @Test
    fun `the screens read these very words`() {
        val readers = listOf(
            "feature/kernel/src/main/kotlin/me/meeshy/app/kernel/KernelScreen.kt" to "R.string.kernel_title",
            "feature/settings/src/main/kotlin/me/meeshy/app/settings/SecurityScreen.kt" to "R.string.kernel_title",
            "sdk-ui/src/main/kotlin/me/meeshy/ui/component/composer/ComposerAttachmentTray.kt" to "ComposerDrawerTab.Kernel -> R.string.composer_drawer_tab_kernel",
        )

        readers.forEach { (path, key) -> assertWithMessage(path).that(File(android, path).readText()).contains(key) }
    }
}
