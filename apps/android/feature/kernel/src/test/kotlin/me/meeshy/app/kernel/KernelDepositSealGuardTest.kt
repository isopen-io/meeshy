package me.meeshy.app.kernel

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * #25158 : un ajout sans code se scelle pour une clé PROUVÉE, par un seul endroit. Un second appel à libsignal dans le
 * Kernel pourrait sceller pour une clé que la passerelle a choisie. Ce témoin vit ici pour la même raison que
 * [KernelNoDiskTest] : ce module déclare les sources du cœur et du transport en entrées de sa tâche de test.
 */
class KernelDepositSealGuardTest {
    private val roots = listOf(
        "apps/android/core/kernel/src/main/kotlin",
        "apps/android/feature/kernel/src/main/kotlin",
        "apps/android/sdk-core/src/main/kotlin/me/meeshy/sdk/kernel",
    )

    private val sources: List<File> by lazy {
        val repository = generateSequence(File(".").absoluteFile) { it.parentFile }.first { File(it, roots.first()).isDirectory }
        roots.flatMap { root -> File(repository, root).walkTopDown().filter { it.extension == "kt" } }
    }

    private fun naming(vararg words: String): List<String> =
        sources.filter { file -> file.readText().let { text -> words.any { it in text } } }.map { it.name }

    @Test
    fun `libsignal n'est appele que par le sceau des depots`() {
        assertThat(sources.size).isAtLeast(40)
        assertThat(naming("org.signal.libsignal")).containsExactly("KernelDepositBox.kt")
    }

    @Test
    fun `un seul fichier scelle pour une cle de depot, celle que l'epingle a prouvee`() {
        assertThat(naming("KernelDepositBox.seal(")).containsExactly("KernelDepositor.kt")
    }
}
