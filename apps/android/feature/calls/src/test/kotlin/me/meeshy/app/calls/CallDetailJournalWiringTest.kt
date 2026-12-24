package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import java.io.File
import org.junit.Test

/**
 * #17869 — la garde de source du journal d'après l'appel, miroir de iOS `CallTranscriptSection` : « Original · … » sous chaque
 * traduction à l'encre secondaire du thème, la couleur d'auteur qui suit le thème choisi dans l'app (pas celui du système), l'heure
 * en chiffres tabulaires, la bascule au pied du journal avec une sémantique de bascule.
 */
class CallDetailJournalWiringTest {

    private val commentLine = Regex("""^\s*(//|\*|/\*)""")

    private fun calls(): File = generateSequence(File("").absoluteFile) { it.parentFile }
        .map { File(it, "src/main/kotlin/me/meeshy/app/calls") }
        .first { File(it, "CallDetailSections.kt").isFile }

    private fun code(name: String): String =
        File(calls(), name).readLines().filterNot { commentLine.containsMatchIn(it) }.joinToString("\n")

    @Test
    fun `A1_9 - la couleur d'auteur suit le theme de l'app, jamais celui du systeme`() {
        val sections = code("CallDetailSections.kt")

        assertThat(sections).doesNotContain("isSystemInDarkTheme")
        assertThat(sections).contains("MeeshyTheme.isDark")
    }

    @Test
    fun `A1_5 - l'heure d'une phrase est en chiffres tabulaires`() {
        assertThat(code("CallDetailSections.kt")).contains("fontFeatureSettings = \"tnum\"")
    }

    @Test
    fun `A1_8 et A2_3 - l'original se deplie sous chaque traduction a l'encre secondaire du theme`() {
        val sections = code("CallDetailSections.kt")

        assertThat(sections).contains("line.layers(showOriginal)")
        assertThat(sections).doesNotContain("originalBelow")
        assertThat(sections).contains("CallCaptionSecondaryLine(it, ink = MeeshyTheme.tokens.textSecondary)")
        assertThat(code("CallCaptionRow.kt")).contains("ink = MeeshyMediaChromeColors.ChromeSecondary")
    }

    @Test
    fun `#17896 - la bascule inverse les deux lignes en fondu, elle ne remplace plus rien`() {
        val sections = code("CallDetailSections.kt")
        val below = code("CallCaptionRow.kt")

        assertThat(sections).containsMatch("""CallTranscriptRowAccessibility\.label\(\s*line = line,\s*showOriginal = showOriginal,""")
        assertThat(sections).contains("animationSpec = tween(fadeMillis)")
        assertThat(below).contains("val originalWord = stringResource(R.string.call_captions_original)")
        assertThat(below).contains("val translatedWord = stringResource(R.string.call_captions_translated)")
        assertThat(below).contains("CallTranscriptSecondaryKind.ORIGINAL -> originalWord")
        assertThat(below).contains("CallTranscriptSecondaryKind.TRANSLATED -> translatedWord")
    }

    @Test
    fun `A1_15 - la bascule est au pied du journal, une vraie bascule de 48 dp, plus une icone d'en-tete`() {
        val sections = code("CallDetailSections.kt")

        assertThat(sections).doesNotContain("IconButton(")
        assertThat(sections).contains("toggleable(value = showOriginal, role = Role.Switch")
        assertThat(sections).contains("minHeight = 48.dp")
        assertThat(sections.indexOf("OriginalToggle(showOriginal, accent)")).isGreaterThan(sections.indexOf("TranscriptRow(line, showOriginal, reduceMotion)"))
        assertThat(sections.indexOf("OriginalToggle(showOriginal, accent)")).isLessThan(sections.indexOf("TranscriptDeletion(onDelete)\n"))
    }

    @Test
    fun `A1_18 - les deux etats d'une phrase se superposent, seule leur opacite s'anime, aucune phrase ne glisse`() {
        val sections = code("CallDetailSections.kt")
        val row = sections.substringAfter("private fun TranscriptRow(").substringBefore("\n}\n")

        assertThat(row).contains("line.layers(showOriginal).forEachIndexed")
        assertThat(row).contains("Box(Modifier.fillMaxWidth())")
        assertThat(row).contains("animateFloatAsState(")
        assertThat(row).contains("Modifier.graphicsLayer { alpha = presence.value }")
        assertThat(row).doesNotContain("AnimatedContent(")
        assertThat(row).doesNotContain("by animateFloatAsState")
        assertThat(sections).doesNotContain("animateContentSize")
        assertThat(sections).doesNotContain("SizeTransform")
        assertThat(sections).doesNotContain("CallCaptionSecondaryBelow(")
    }

    @Test
    fun `A1_18 - sous Reduire les animations le fondu est court, jamais un glissement`() {
        val sections = code("CallDetailSections.kt")
        val row = sections.substringAfter("private fun TranscriptRow(").substringBefore("\n}\n")

        assertThat(row).contains("val fadeMillis = fadeMillis(reduceMotion)")
        assertThat(row).doesNotContain("slideIn")
        assertThat(row).doesNotContain("translationY")
    }

    @Test
    fun `l'encre de traduction ne va qu'a une traduction servie, jamais a une ligne non servie traduite`() {
        val sections = code("CallDetailSections.kt")

        assertThat(sections).contains("servesTranslation = layer.showsTranslation")
        assertThat(sections).doesNotContain("line.translated != null")
    }

    @Test
    fun `le reglage Reduire les animations se lit une fois pour tout le journal, jamais une fois par phrase`() {
        val sections = code("CallDetailSections.kt")

        assertThat(Regex("""rememberCallReduceMotion\(\)""").findAll(sections).count()).isEqualTo(1)
        assertThat(sections.indexOf("rememberCallReduceMotion()")).isLessThan(sections.indexOf("state.lines.forEach"))
    }
}
