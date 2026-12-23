package me.meeshy.sdk.model.imagine

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * UNE SEULE PORTE (#26088 § 1) — tout « Imager » de l'application passe par `ImagerDoor` : c'est elle qui tait ce qui joue et qui
 * referme l'atelier sur un contenu qui n'a plus le droit de partir. Cette garde lit les sources de production d'`apps/android` et
 * rougit dès qu'un site ouvre l'atelier, lit un contenu ou peint une carte sans elle.
 */
class ImagerDoorSourceGuardTest {

    private data class Source(val path: String, val code: String) {
        val name: String = path.substringAfterLast('/')
        val inWorkshop: Boolean = PACKAGE in path
    }

    /** Ce qui ne se touche que dans un fichier, et lequel. */
    private val heldBy = mapOf(
        """(?<!fun )\bImagerWorkshop\(""" to setOf(DOOR),
        """(?<!class )\b(Bubble|Composed|Rendering)CardSource\(""" to setOf(DOOR),
        """(?<!fun )\brememberCardExportState\(""" to setOf("ImagerWorkshop.kt"),
        """(?<!class )\bCardExportState\(""" to setOf("CardExportState.kt"),
    )

    private val sheets = listOf("CardExportSheet", "CommentCardExportSheet", "SceneCardExportSheet", "DiscussionCardExportSheet")

    private fun bypasses(sources: List<Source>): List<String> = sources.flatMap { source ->
        heldBy.filter { (call, holders) -> source.name !in holders && Regex(call).containsMatchIn(source.code) }.keys.map { "${source.path}: $it" } +
            if (!source.inWorkshop && PAINTS.containsMatchIn(source.code)) listOf("${source.path}: peint une carte hors de l'atelier") else emptyList()
    }

    @Test
    fun `nobody opens the workshop, reads its content or paints a card without the door`() {
        assertThat(sources.size).isAtLeast(1_000)
        assertWithMessage("appels qui contournent ImagerDoor").that(bypasses(sources)).isEmpty()
    }

    @Test
    fun `each of the four sheets goes through the door, and something in the app opens it`() {
        val door = sources.single { it.name == DOOR }.code
        assertThat(Regex("""(?<!fun )\bImagerDoor\(""").findAll(door).count()).isEqualTo(sheets.size)
        assertThat(Regex("""\bprivate fun ImagerDoor\(""").containsMatchIn(door)).isTrue()
        for (sheet in sheets) {
            assertThat(door).contains("fun $sheet(")
            assertWithMessage("$sheet n'a pas d'appelant")
                .that(sources.any { it.name != DOOR && Regex("""(?<!fun )\b$sheet\(""").containsMatchIn(it.code) }).isTrue()
        }
    }

    /** § 7 — un nom tu ne part par aucune sortie voisine : ni par ce que TalkBack lit, ni par ce que le partage emporte. */
    @Test
    fun `what speaks or shares never reads an author, and a share carries its file alone`() {
        val workshop = sources.filter { it.inWorkshop }
        val spoken = workshop.filter { SPEAKS.containsMatchIn(it.code) }
        assertThat(spoken).isNotEmpty()
        assertWithMessage("un nom lu à côté de l'image").that(spoken.filter { NAMES.containsMatchIn(it.code) }.map { it.path }).isEmpty()
        assertThat(workshop.flatMap { Regex("""\bEXTRA_\w+""").findAll(it.code).map { found -> found.value } }.toSet()).containsExactly("EXTRA_STREAM")
    }

    @Test
    fun `the guard sees a bypass`() {
        val rogue = listOf(
            Source("feature/feed/src/main/kotlin/me/meeshy/app/feed/Rogue.kt", "fun x() { CardOutput.share(context, input, title, pictures) }"),
            Source("feature/chat/src/main/kotlin/$PACKAGE/Rogue.kt", "fun x() { ImagerWorkshop(source, viewer, null, previews, tools) {} }"),
            Source("feature/chat/src/main/kotlin/me/meeshy/app/chat/Rogue.kt", "val source = BubbleCardSource(bubble, viewer, 0L, false)"),
        )
        assertThat(bypasses(rogue)).hasSize(3)
    }

    private companion object {
        const val DOOR = "ImagerDoor.kt"
        const val PACKAGE = "me/meeshy/app/chat/export"
        val PAINTS = Regex("""\b(CardRenderer|CardOutput|CardMotionOutput|CardMotionEncoder|CardPainter)\.""")
        val SPEAKS = Regex("""\b(contentDescription|stateDescription|semantics|putExtra)\b""")
        val NAMES = Regex("""\.(author|handle|username|displayName)\b""")
        val COMMENTS = Regex("""/\*.*?\*/|//[^\n]*""", RegexOption.DOT_MATCHES_ALL)

        val root: File = generateSequence(File("").absoluteFile) { it.parentFile }
            .first { File(it, "scripts/check-file-budget.sh").isFile && File(it, "settings.gradle.kts").isFile }

        val sources: List<Source> = root.walkTopDown()
            .onEnter { it.name !in setOf("build", ".gradle", ".git", "node_modules", "test", "androidTest") }
            .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.path }
            .map { Source(it.relativeTo(root).path, COMMENTS.replace(it.readText(), "")) }
            .toList()
    }
}
