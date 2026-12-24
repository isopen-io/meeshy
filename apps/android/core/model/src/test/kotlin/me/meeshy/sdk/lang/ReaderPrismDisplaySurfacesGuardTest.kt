package me.meeshy.sdk.lang

import com.google.common.truth.Truth.assertThat
import org.junit.Test
import java.io.File

/**
 * `ReaderPrism.resolve` dit ce que la personne sait lire, `ReaderPrism.displayed` ce qu'un écran montre sans geste
 * (#26314). Seuls les sites qui PROPOSENT une langue, demandent une traduction ou font leurs propres sous-titres lisent
 * le premier : un site de plus qui AFFICHERAIT par `resolve` imposerait la traduction à qui ne l'a pas choisie.
 */
class ReaderPrismDisplaySurfacesGuardTest {

    private val proposing = setOf(
        "sdk-ui/src/main/kotlin/me/meeshy/ui/component/bubble/MessageLanguageStrip.kt",
        "core/model/src/main/kotlin/me/meeshy/sdk/model/LanguageExplorerOrder.kt",
        "core/model/src/main/kotlin/me/meeshy/sdk/model/scene/SceneReaderLanguages.kt",
        "core/model/src/main/kotlin/me/meeshy/sdk/model/legal/LegalDocumentCatalog.kt",
        "feature/calls/src/main/kotlin/me/meeshy/app/calls/CallCaptionsCapability.kt",
        "feature/calls/src/main/kotlin/me/meeshy/app/calls/CallDetailTranscriptViewModel.kt",
        "feature/chat/src/main/kotlin/me/meeshy/app/chat/ChatTranslationController.kt",
        "feature/chat/src/main/kotlin/me/meeshy/app/chat/ChatRealtimeController.kt",
        "feature/feed/src/main/kotlin/me/meeshy/app/feed/PostLanguageExplorer.kt",
        "feature/stories/src/main/kotlin/me/meeshy/app/stories/StoryViewerViewModel.kt",
    )

    private val androidRoot: File =
        generateSequence(File("").absoluteFile, File::getParentFile).first { File(it, "settings.gradle.kts").exists() }

    private fun sources(): Sequence<File> = sequenceOf("app", "core", "feature", "sdk-core", "sdk-ui")
        .flatMap { File(androidRoot, it).walkTopDown().onEnter { dir -> dir.name != "build" && dir.name != "test" } }
        .filter { it.extension == "kt" && "/src/main/" in it.path }

    @Test
    fun `only the surfaces that propose a language read what the person can read`() {
        val scanned = sources().toList()
        val reading = scanned.filter { "ReaderPrism.resolve(" in it.readText() }.map { it.relativeTo(androidRoot).path }.toSet()

        assertThat(scanned.size).isGreaterThan(500)
        assertThat(reading).isEqualTo(proposing)
    }
}
