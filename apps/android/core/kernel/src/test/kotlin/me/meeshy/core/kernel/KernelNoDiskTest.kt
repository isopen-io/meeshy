package me.meeshy.core.kernel

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * #24428 — conception § 5.3 : ni clé ni clair du Kernel ne touche le disque. Les clés vivent dans `KernelKeyRing`, le
 * clair dans la composition, et rien d'autre ne s'écrit. Ce témoin lit les sources du coffre (le cœur, l'écran et le
 * transport) et refuse toute API qui persiste : un ajout qui en aurait besoin se discute, il ne passe pas en silence.
 */
class KernelNoDiskTest {

    private val forbidden = listOf(
        "FileOutputStream", "openFileOutput", "RandomAccessFile", "Files.write", "createTempFile",
        "writeBytes(", "writeText(", "appendBytes(", "appendText(",
        "SharedPreferences", "DataStore", "androidx.datastore", "EncryptedFile", "MediaStore",
        "cacheDir", "filesDir", "externalCacheDir", "getExternalFilesDir",
        "SQLiteDatabase", "androidx.room", "java.io.File",
    )

    private val roots = listOf(
        "apps/android/core/kernel/src/main/kotlin",
        "apps/android/feature/kernel/src/main/kotlin",
        "apps/android/sdk-core/src/main/kotlin/me/meeshy/sdk/kernel",
    )

    private fun repository(): File {
        var dir: File? = File(".").absoluteFile
        while (dir != null) {
            if (File(dir, roots.first()).isDirectory) return dir
            dir = dir.parentFile
        }
        throw AssertionError("Racine du dépôt introuvable depuis ${File(".").absolutePath}")
    }

    private fun sources(): List<File> {
        val repo = repository()
        return roots.flatMap { root -> File(repo, root).walkTopDown().filter { it.isFile && it.extension == "kt" }.toList() }
    }

    private fun code(file: File): List<Pair<Int, String>> = file.readLines()
        .mapIndexed { index, line -> index + 1 to line.trim() }
        .filterNot { (_, line) -> line.startsWith("*") || line.startsWith("/*") || line.startsWith("//") }

    @Test
    fun `aucune source du Kernel n'écrit sur le disque`() {
        val hits = sources().flatMap { file ->
            code(file).flatMap { (number, line) -> forbidden.filter { it in line }.map { "${file.name}:$number « $it »" } }
        }

        assertThat(hits).isEmpty()
    }

    @Test
    fun `le témoin lit bien le coffre, l'écran et le transport`() {
        val names = sources().map { it.name }

        assertThat(names).containsAtLeast("KernelVault.kt", "KernelKeyRing.kt", "KernelScreen.kt", "RetrofitKernelTransport.kt")
        assertThat(names.size).isAtLeast(30)
    }
}
