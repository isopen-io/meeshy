package me.meeshy.app

import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * #26785 : widgets, raccourcis de l'icône et liens « récente » lisent le cache des conversations hors de la liste. Un chat
 * protégé n'y paraît pas : chaque lecture passe par les verrous, et une nouvelle surface qui l'oublie tombe ici.
 */
class ProtectedChatSourceGuardTest {

    private fun appSources(): List<File> {
        var dir: File? = File(".").canonicalFile
        while (dir != null && !File(dir, "gradle/libs.versions.toml").isFile) dir = dir.parentFile
        val root = checkNotNull(dir) { "racine apps/android introuvable" }
        return File(root, "app/src/main/kotlin").walkTopDown().filter { it.extension == "kt" }.toList()
    }

    @Test
    fun `aucune lecture des conversations recentes n'echappe aux verrous`() {
        val reads = appSources().flatMap { file ->
            file.readLines().filter { "recentCachedConversations(" in it }.map { file.name to it.trim() }
        }
        val unguarded = reads.filterNot { (_, line) -> Regex("""unprotected\(.*recentCachedConversations\(\)""").containsMatchIn(line) }

        assertWithMessage("lectures trouvées").that(reads).isNotEmpty()
        assertWithMessage("lectures sans verrou, hors du raccourci qui filtre lui-même")
            .that(unguarded).containsExactly("LauncherShortcuts.kt" to "val cached = conversations.recentCachedConversations()")
        assertWithMessage("le raccourci filtre ce qu'il lit")
            .that(appSources().single { it.name == "LauncherShortcuts.kt" }.readText()).contains("locks.unprotected(cached)")
    }
}
