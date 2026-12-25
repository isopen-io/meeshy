package me.meeshy.app.chat

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/** Le panneau d'ajout n'a qu'une photothèque et qu'un sélecteur de fichiers (#23118, #23120), quel que soit l'endroit touché. */
class ComposerSinglePhotoLibraryTest {

    private val hosts = File("src/main/kotlin/me/meeshy/app/chat").listFiles { file -> file.extension == "kt" }.orEmpty().toList()

    @Test
    fun `la phototheque du systeme n'est ouverte que par la barre de saisie`() {
        assertThat(opening("ActivityResultContracts.PickMultipleVisualMedia(")).containsExactly("ChatComposer.kt")
    }

    @Test
    fun `la grille des medias recents rend sa derniere case a l'hote`() {
        val grid = hosts.single { it.name == "RecentMediaGrid.kt" }.readText()

        assertThat(grid).doesNotContain("rememberLauncherForActivityResult")
        assertThat(grid).contains("onOpenLibrary: (() -> Unit)?")
    }

    private fun opening(contract: String): List<String> =
        hosts.flatMap { file -> List(file.readText().windowed(contract.length).count { it == contract }) { file.name } }
}
