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

    private val folders = KernelWrittenWords.folders
    private val android = KernelWrittenWords.android

    /** Où le nom se montre : le module, puis la chaîne que son écran affiche. */
    private val shown = listOf(
        "feature/kernel" to "kernel_title",
        "feature/settings" to "kernel_title",
        "sdk-ui" to "composer_drawer_tab_kernel",
    )

    @Test
    fun `the title and the tab say Kernel in the seven languages`() {
        shown.forEach { (module, name) ->
            folders.forEach { folder ->
                assertWithMessage("$module/$folder $name").that(KernelWrittenWords.of(module, folder, name)).containsExactly("Kernel")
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
