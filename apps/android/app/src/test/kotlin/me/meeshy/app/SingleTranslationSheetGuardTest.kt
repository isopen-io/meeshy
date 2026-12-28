package me.meeshy.app

import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

// #26318 : UNE SEULE feuille de traduction, celle du kit (K58). Elle se monte en deux endroits, le message et le contenu
// social, et toute demande passe par TranslationRequestCenter. Cette garde lit la SOURCE : aucune ancienne feuille ne
// revient, aucun écran ne monte la sienne, aucun ne demande une traduction par un autre chemin.
class SingleTranslationSheetGuardTest {

    private val retired = listOf(
        "MessageLanguageExplorerSheet",
        "AudioTranslationSheet",
        "PostTranslationSheet",
        "StoryLanguageSheet",
        "CommentTranslationSheet",
        "TranslationSocketRequester",
        "TranslationRequestBuffer",
        "requestOnDemandTranslation",
        "translatePost",
        "translateComment",
        "translateStory",
    )

    private val hosts = listOf("ChatTranslationSheetHost.kt", "SocialTranslationMark.kt")

    private fun androidRoot(): File {
        var dir: File? = File(".").canonicalFile
        while (dir != null && !File(dir, "gradle/libs.versions.toml").isFile) dir = dir.parentFile
        return checkNotNull(dir) { "racine apps/android introuvable" }
    }

    private fun mainSources(): List<File> =
        androidRoot().walkTopDown()
            .onEnter { it.name != "build" && it.name != "node_modules" }
            .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.path }
            .toList()

    private fun List<File>.linesMatching(pattern: Regex): List<String> = flatMap { file ->
        file.readLines().mapIndexedNotNull { index, line -> "${file.name}:${index + 1}".takeIf { pattern.containsMatchIn(line) } }
    }

    @Test
    fun `aucune ancienne feuille ni demande de traduction ne revient`() {
        val sources = mainSources()
        assertWithMessage("la garde ne voit plus les sources").that(sources.size).isGreaterThan(1000)
        assertWithMessage("ancien parcours de traduction (passer par MeeshyTranslationSheetHost et TranslationRequestCenter)")
            .that(sources.linesMatching(Regex("""\b(${retired.joinToString("|")})\b"""))).isEmpty()
    }

    @Test
    fun `la feuille du kit ne se monte que dans ses deux hotes`() {
        val mounting = Regex("""\bMeeshyTranslationSheetHost\(""")
        val found = mainSources().filter { it.name != "MeeshyTranslationSheet.kt" && mounting.containsMatchIn(it.readText()) }.map { it.name }
        assertWithMessage("hotes de la feuille de traduction").that(found).containsExactlyElementsIn(hosts)
    }
}
