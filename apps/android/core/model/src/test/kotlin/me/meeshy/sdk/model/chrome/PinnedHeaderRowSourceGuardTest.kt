package me.meeshy.sdk.model.chrome

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * LA RANGÉE D'EN-TÊTE D'UN ÉCRAN À RAIL NE CÈDE RIEN AU DÉFILEMENT (directive porteur du 2026-12-18, #24573). Sur Chats
 * et Feed, le titre et ses boutons restent visibles, lus par TalkBack et touchables ; c'est le rail de stories qui se
 * réduit, en une bande posée dans SA rangée sous la barre. Cette garde lit les sources de production d'`apps/android` et
 * rougit dès qu'un site reprend l'ancien montage :
 *  (a) un écran à rail qui relit le mouvement de la liste pour masquer ou désactiver ses actions ;
 *  (b) l'en-tête repliable qui efface son titre à mesure que la bande arrive, ou le retire de l'arbre d'accessibilité ;
 *  (c) la bande qui reprend un dégagement de fin de piste : sa marge de fin est sa marge de début ;
 *  (d) une cote de l'ancien montage (l'accessoire de titre, la barre de 60 dp) qui revient sous son nom.
 *
 * Les écrans à rail sont DÉRIVÉS — un fichier d'écran qui nomme le slot `pinnedBand` —, jamais listés : un troisième
 * écran entre dans la garde le jour où il reçoit la bande. L'ordre des deux rangées à l'écran se prouve sur le rendu
 * (`CollapsibleHeaderPinnedBandTest`, `:sdk-ui`).
 */
class PinnedHeaderRowSourceGuardTest {

    private data class Source(val path: String, val text: String) {
        val code: List<String> = BLOCK_COMMENT
            .replace(text) { comment -> "\n".repeat(comment.value.count { it == '\n' }) }
            .lines()
            .map { LINE_COMMENT.replace(it, "") }
        val body: String = code.joinToString("\n")
        private val isScreenSource: Boolean = SCREEN_MODULE.containsMatchIn(path)
        val isRailScreen: Boolean = isScreenSource && PINNED_BAND_SLOT.containsMatchIn(body)
        val declaresTheHeader: Boolean = HEADER_DECLARATION in body
        val mountsTheHeader: Boolean = HEADER_CALL in body
        val laysOutTheBand: Boolean = isScreenSource && BAND_LAYOUT in body
    }

    private fun hits(sources: List<Source>, pattern: Regex): List<String> = sources.flatMap { source ->
        source.code.filter { pattern.containsMatchIn(it) }.map { "${source.path}: ${it.trim()}" }
    }

    private fun railScreens(sources: List<Source>): List<Source> = sources.filter { it.isRailScreen }

    private fun headers(sources: List<Source>): List<Source> = sources.filter { it.declaresTheHeader }

    private fun bands(sources: List<Source>): List<Source> = sources.filter { it.laysOutTheBand }

    private fun motionReads(sources: List<Source>): List<String> = hits(railScreens(sources), SCROLL_MOTION)

    private fun titleYields(sources: List<Source>): List<String> =
        hits(headers(sources), FADING_ALPHA) + hits(headers(sources), SEMANTICS_REMOVAL).filterNot { CENTER_REVEAL in it }

    private fun trailingClearances(sources: List<Source>): List<String> =
        bands(sources).filter { ASYMMETRIC_END.containsMatchIn(it.body) }.map { it.path }

    private fun legacyNames(sources: List<Source>): List<String> =
        hits(sources, LEGACY_NAME) + hits(sources.filter { it.mountsTheHeader }, TITLE_ACCESSORY)

    @Test
    fun `les ecrans a rail, l'en-tete et la bande sont derives du code, et ceux qu'on connait en sont`() {
        assertThat(production.size).isGreaterThan(500)
        assertThat(railScreens(production).map { it.path }).containsAtLeast(
            "feature/conversations/src/main/kotlin/me/meeshy/app/conversations/ConversationListScreen.kt",
            "feature/conversations/src/main/kotlin/me/meeshy/app/conversations/ConversationListHeader.kt",
            "feature/feed/src/main/kotlin/me/meeshy/app/feed/FeedScreen.kt",
            "feature/feed/src/main/kotlin/me/meeshy/app/feed/FeedHeader.kt",
        )
        assertThat(headers(production).map { it.path }).containsExactly(HEADER)
        assertThat(bands(production).map { it.path }).containsExactly(BAND)
    }

    @Test
    fun `aucun ecran a rail ne relit le mouvement de la liste pour cacher ou desactiver ses actions`() {
        assertWithMessage("les boutons de l'en-tête d'un écran à rail restent visibles et touchables pendant le défilement (#24573)")
            .that(motionReads(production)).isEmpty()
    }

    @Test
    fun `l'en-tete repliable ne retire jamais son titre, ni a l'oeil ni a TalkBack`() {
        assertWithMessage("le titre garde son opacité et sa sémantique : la bande a sa rangée sous la barre, elle ne prend la place de rien")
            .that(titleYields(production)).isEmpty()
    }

    @Test
    fun `la marge de fin de la bande est sa marge de debut`() {
        assertWithMessage("la bande ne passe plus sous les boutons : aucun dégagement de fin de piste, une marge horizontale")
            .that(trailingClearances(production)).isEmpty()
    }

    @Test
    fun `aucune cote de l'ancien montage ne revient sous son nom`() {
        assertWithMessage("l'accessoire de titre et la barre de 60 dp n'existent plus : lire `pinnedBandReveal` et `PINNED_CHROME_HEIGHT`")
            .that(legacyNames(production)).isEmpty()
    }

    @Test
    fun `la garde PEUT tomber - chaque retour de l'ancien montage est vu`() {
        fun planted(path: String, text: String): List<Source> = listOf(Source(path, text))
        val slot = "PlantedHeader(pinnedBand = pinnedBand)"
        val header = "fun CollapsibleHeader("
        val band = "val band = PinnedBandReveal(reveal)"

        assertThat(motionReads(planted(SCREEN, "$slot\nval shown = ScrollMotionVisibility.isVisible(moving, quiet)"))).hasSize(1)
        assertThat(motionReads(planted(SCREEN, "$slot\nRow(Modifier.hiddenWhileScrolling()) { }"))).hasSize(1)
        assertThat(motionReads(planted(SCREEN, "$slot\nActionButton(enabled = actionsVisible)"))).hasSize(1)
        assertThat(titleYields(planted(KIT, "$header\nColumn(Modifier.graphicsLayer { alpha = 1f - reveal })"))).hasSize(1)
        assertThat(titleYields(planted(KIT, "$header\n.then(if (reveal > 0.5f) Modifier.clearAndSetSemantics { } else Modifier)"))).hasSize(1)
        assertThat(trailingClearances(planted(SCREEN, "$band\nLazyRow(contentPadding = PaddingValues(\n    start = 16.dp,\n    end = 124.dp,\n))"))).hasSize(1)
        assertThat(legacyNames(planted(KIT, "val reveal = m.inlineAccessoryReveal(offset)"))).hasSize(1)
        assertThat(legacyNames(planted(KIT, "val height = CollapsibleHeaderMetrics.ACCESSORY_COLLAPSED_HEIGHT"))).hasSize(1)
        assertThat(legacyNames(planted(SCREEN, "CollapsibleHeader(title = title, titleAccessory = band)"))).hasSize(1)
    }

    @Test
    fun `la garde laisse passer le montage en vigueur et ce qui n'est pas un ecran a rail`() {
        fun planted(path: String, text: String): List<Source> = listOf(Source(path, text))
        val slot = "PlantedHeader(pinnedBand = pinnedBand)"
        val header = "fun CollapsibleHeader("
        val band = "val band = PinnedBandReveal(reveal)"

        assertThat(motionReads(planted(SCREEN, slot))).isEmpty()
        assertThat(motionReads(planted(SCREEN, "ChatHeader(title = title)\nRow(Modifier.hiddenWhileScrolling()) { }"))).isEmpty()
        assertThat(motionReads(planted(KIT, "$slot\ntween(ScrollMotionVisibility.FADE_DURATION_MS)"))).isEmpty()
        assertThat(motionReads(planted(SCREEN, "/** Autrefois : ScrollMotionVisibility. */\n$slot"))).isEmpty()
        assertThat(titleYields(planted(KIT, "$header\nBox(Modifier.graphicsLayer { alpha = reveal })"))).isEmpty()
        assertThat(titleYields(planted(KIT, "$header\n.then(if (revealOpacity < 0.5f) Modifier.clearAndSetSemantics { } else Modifier)"))).isEmpty()
        assertThat(trailingClearances(planted(SCREEN, "$band\nLazyRow(contentPadding = PaddingValues(horizontal = MeeshySpacing.lg))"))).isEmpty()
        assertThat(legacyNames(planted(KIT, "val reveal = m.pinnedBandReveal(offset)"))).isEmpty()
        assertThat(legacyNames(planted(KIT, "MeeshyToggleRow(title = title, titleAccessory = { Badge() })"))).isEmpty()
    }

    private companion object {
        const val HEADER = "sdk-ui/src/main/kotlin/me/meeshy/ui/component/chrome/CollapsibleHeader.kt"
        const val BAND = "feature/stories/src/main/kotlin/me/meeshy/app/stories/PinnedStoryTrailBand.kt"
        const val SCREEN = "feature/planted/src/main/kotlin/PlantedScreen.kt"
        const val KIT = "sdk-ui/src/main/kotlin/PlantedChrome.kt"
        const val HEADER_DECLARATION = "fun CollapsibleHeader("
        const val HEADER_CALL = "CollapsibleHeader("
        const val BAND_LAYOUT = "PinnedBandReveal("
        const val CENTER_REVEAL = "revealOpacity"

        private val SKIPPED_DIRECTORIES: Set<String> = setOf("build", ".gradle", ".git", "node_modules")

        private fun androidRoot(): File {
            var dir: File? = File("").absoluteFile
            while (dir != null) {
                if (File(dir, "scripts/check-file-budget.sh").isFile && File(dir, "settings.gradle.kts").isFile) return dir
                dir = dir.parentFile
            }
            error("apps/android introuvable depuis ${File("").absolutePath} : la garde ne lirait rien")
        }

        val production: List<Source> by lazy {
            val root = androidRoot()
            root.walkTopDown()
                .onEnter { it.name !in SKIPPED_DIRECTORIES }
                .filter { it.isFile && it.extension == "kt" && "/src/main/" in it.invariantSeparatorsPath }
                .map { Source(it.relativeTo(root).invariantSeparatorsPath, it.readText()) }
                .toList()
        }

        val BLOCK_COMMENT = Regex("""(?ms)^[ \t]*/\*.*?\*/""")
        val LINE_COMMENT = Regex("""(^|\s)//.*$""")

        /** Un écran vit dans un module d'écran ; le kit (`sdk-ui`) et les lois (`core`) n'en sont pas. */
        val SCREEN_MODULE = Regex("""^(?:feature|app)/""")
        val PINNED_BAND_SLOT = Regex("""\bpinnedBand\b""")

        /** Ce qui lit le mouvement d'une liste pour effacer un bouton, et le drapeau qui en sortait. */
        val SCROLL_MOTION = Regex(
            """\b(?:ScrollMotionVisibility|hiddenWhileScrolling|LocalScrollMotionActive|rememberScrollMotionActive|actionsVisible)\b""",
        )

        /** `alpha = 1f - reveal` : un fondu qui s'efface à mesure qu'autre chose arrive. */
        val FADING_ALPHA = Regex("""\balpha\s*=\s*1f\s*-""")
        val SEMANTICS_REMOVAL = Regex("""\bclearAndSetSemantics\s*\{""")

        /** `PaddingValues(start = …, end = …)` : une marge de fin posée à part de la marge de début. */
        val ASYMMETRIC_END = Regex("""\bPaddingValues\([^()]*\bend\s*=""")

        val LEGACY_NAME = Regex(
            """\b(?:inlineAccessoryReveal|inlineReveal|hasTitleAccessory|INLINE_ACCESSORY_\w+|ACCESSORY_COLLAPSED_HEIGHT|ACCESSORY_TRAILING_CLEARANCE|AccessoryCollapsedHeight|pinnedAccessoryHeight)\b""",
        )
        val TITLE_ACCESSORY = Regex("""\btitleAccessory\b""")
    }
}
