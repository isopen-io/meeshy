package me.meeshy.app.game.photo

import com.google.common.truth.Truth.assertThat
import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Test

/**
 * Un compte supprimé quitte l'appareil avec son jeu (iOS `DeletedAccountRetirement`, #10482) : son dossier du jeu part
 * en entier, Chronique, photos et mémoire des invitations comprises ; le dossier d'un autre compte reste.
 */
class GameAccountFolderEraserTest {

    private val files: File = Files.createTempDirectory("files").toFile()

    @After fun tearDown() {
        files.deleteRecursively()
    }

    private fun seed(account: String): File {
        val folder = File(File(files, "MeeshyGame"), account)
        File(folder, "Notebook").mkdirs()
        File(folder, "Notebook/index.json").writeText("{}")
        File(folder, "Notebook/meesh_12.jpg").writeBytes(byteArrayOf(1, 2, 3))
        File(folder, "photo-alerts.json").writeText("{}")
        return folder
    }

    private val eraser = GameAccountFolderEraser { files }

    @Test
    fun `le dossier du jeu du compte supprime part en entier`() {
        val folder = seed("u1")

        assertThat(eraser.erase("u1")).isTrue()
        assertThat(folder.exists()).isFalse()
    }

    @Test
    fun `le dossier d un autre compte et celui sans compte restent`() {
        seed("u1")
        val other = seed("u2")
        val anonymous = seed("anonymous")

        eraser.erase("u1")

        assertThat(File(other, "Notebook/meesh_12.jpg").exists()).isTrue()
        assertThat(File(other, "photo-alerts.json").exists()).isTrue()
        assertThat(File(anonymous, "Notebook/index.json").exists()).isTrue()
    }

    @Test
    fun `un compte sans dossier du jeu n a rien a effacer`() {
        assertThat(eraser.erase("u3")).isTrue()
        assertThat(File(files, "MeeshyGame").exists()).isFalse()
    }

    @Test
    fun `ce qui ne nomme aucun compte n efface rien`() {
        val root = File(files, "MeeshyGame")
        seed("u1")

        assertThat(eraser.erase("../MeeshyGame")).isTrue()
        assertThat(eraser.erase("")).isTrue()
        assertThat(File(root, "u1/Notebook/index.json").exists()).isTrue()
    }

    @Test
    fun `le dossier du compte est celui ou vit sa Chronique`() {
        assertThat(GamePhotoNotebook.folder(files, "u1").parentFile).isEqualTo(GamePhotoNotebook.accountFolder(files, "u1"))
    }
}
