package me.meeshy.ui.component.kit

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.float
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test

/** K51 — la marque de traduction annonce ce que l'hôte rend et ne résout rien. */
class MeeshyTranslationMarkTest {

    private fun resolve(
        density: MeeshyTranslationMarkDensity = MeeshyTranslationMarkDensity.Line,
        mode: MeeshyTranslationMarkMode = MeeshyTranslationMarkMode.Translated,
        hasToggle: Boolean = true,
        isPressed: Boolean = false,
        status: MeeshyTranslationMarkStatus = MeeshyTranslationMarkStatus.Ready,
        widthDp: Float = 390f,
        reduceMotion: Boolean = false,
    ) = MeeshyTranslationMarkRecipe.resolve(density, mode, hasToggle, isPressed, status, widthDp, reduceMotion)

    @Test
    fun `l'icone seule ne dit pas de mot et ne bascule pas`() {
        val icon = resolve(density = MeeshyTranslationMarkDensity.Icon)
        assertThat(icon.showsMention).isFalse()
        assertThat(icon.showsToggle).isFalse()
        assertThat(resolve().showsMention).isTrue()
    }

    @Test
    fun `l'annonce d'avant l'envoi n'a pas de bascule`() {
        assertThat(resolve(mode = MeeshyTranslationMarkMode.Announce).showsToggle).isFalse()
        assertThat(resolve(hasToggle = false).showsToggle).isFalse()
        assertThat(resolve().showsToggle).isTrue()
    }

    @Test
    fun `sous 320 de large le point s'en va et la bascule passe sous la mention`() {
        val narrow = resolve(widthDp = 300f)
        assertThat(narrow.wrapsToggle).isTrue()
        assertThat(narrow.showsSeparator).isFalse()
        val wide = resolve(widthDp = 320f)
        assertThat(wide.wrapsToggle).isFalse()
        assertThat(wide.showsSeparator).isTrue()
        assertThat(resolve(widthDp = 300f, hasToggle = false).wrapsToggle).isFalse()
    }

    @Test
    fun `les mesures - glyphe 16, texte 12,5 ou 13 a l'annonce, graisses 400 et 700, cible 44`() {
        val v = resolve()
        assertThat(v.glyphSizeDp).isEqualTo(16f)
        assertThat(v.textSizeSp).isEqualTo(12.5f)
        assertThat(resolve(mode = MeeshyTranslationMarkMode.Announce).textSizeSp).isEqualTo(13f)
        assertThat(v.mentionWeight).isEqualTo(400)
        assertThat(v.toggleWeight).isEqualTo(700)
        assertThat(v.separatorSpacingDp).isEqualTo(7f)
        assertThat(v.tapTargetDp).isEqualTo(44f)
    }

    @Test
    fun `l'original est servi - le glyphe s'eteint`() {
        assertThat(resolve(mode = MeeshyTranslationMarkMode.Original).glyphIsMuted).isTrue()
        assertThat(resolve(mode = MeeshyTranslationMarkMode.Translated).glyphIsMuted).isFalse()
    }

    @Test
    fun `presse la bascule descend a 0,94 et son encre a 62 pour cent - rien sans bascule`() {
        val pressed = resolve(isPressed = true)
        assertThat(pressed.toggleScale).isEqualTo(0.94f)
        assertThat(pressed.toggleInkOpacity).isEqualTo(0.62f)
        assertThat(resolve(isPressed = true, hasToggle = false).toggleScale).isEqualTo(1f)
        assertThat(resolve().toggleScale).isEqualTo(1f)
    }

    @Test
    fun `chaque etat a son signe, ses encres et son toucher - les vecteurs communs`() {
        val rows = vectors.getValue("etats").jsonArray.map { it.jsonObject }
        assertThat(rows.map { it.word("etat") }).containsExactlyElementsIn(statuses.keys)
        rows.forEach { row ->
            val values = resolve(density = MeeshyTranslationMarkDensity.Action, status = statuses.getValue(row.word("etat")))
            assertWithMessage("$row").that(values.glyph.name.lowercase()).isEqualTo(row.word("glyphe"))
            assertWithMessage("$row").that(values.glyphInk.name.lowercase()).isEqualTo(row.word("encreGlyphe"))
            assertWithMessage("$row").that(values.toggleInk.name.lowercase()).isEqualTo(row.word("encreVerbe"))
            assertWithMessage("$row").that(values.acceptsToggle).isEqualTo(row.getValue("toucher").jsonPrimitive.boolean)
        }
    }

    @Test
    fun `contre un drapeau, chaque etat a son petit signe, et le repos aucun - les vecteurs communs`() {
        val rows = vectors.getValue("drapeau").jsonArray.map { it.jsonObject }
        assertThat(rows.map { it.word("etat") }).containsExactlyElementsIn(statuses.keys)
        rows.forEach { row ->
            val values = resolve(density = MeeshyTranslationMarkDensity.Action, status = statuses.getValue(row.word("etat")))
            assertWithMessage("$row").that(values.flagSign?.name?.lowercase()).isEqualTo(row.getValue("signe").jsonPrimitive.contentOrNull)
        }
        val measures = vectors.getValue("mesures").jsonObject
        assertThat(MeeshyTranslationMarkRecipe.FLAG_SIZE_SP).isEqualTo(measures.getValue("drapeau").jsonPrimitive.float)
        assertThat(MeeshyTranslationMarkRecipe.FLAG_SIGN_SIZE_DP).isEqualTo(measures.getValue("signeDrapeau").jsonPrimitive.float)
    }

    @Test
    fun `l'anneau montre la part mesuree, tourne sans mesure, et reste fixe sous mouvement reduit`() {
        assertThat(resolve(status = MeeshyTranslationMarkStatus.Pending(0.4f)).ringFraction).isEqualTo(0.4f)
        assertThat(resolve(status = MeeshyTranslationMarkStatus.Pending()).ringFraction).isNull()
        assertThat(resolve(status = MeeshyTranslationMarkStatus.Pending(), reduceMotion = true).ringFraction)
            .isEqualTo(MeeshyProgressRingRecipe.SWEEP_FRACTION)
        assertThat(resolve(status = MeeshyTranslationMarkStatus.Failed, reduceMotion = true).ringFraction).isNull()
    }

    private val statuses = mapOf(
        "ready" to MeeshyTranslationMarkStatus.Ready,
        "pending" to MeeshyTranslationMarkStatus.Pending(),
        "waiting" to MeeshyTranslationMarkStatus.Waiting,
        "failed" to MeeshyTranslationMarkStatus.Failed,
        "unavailable" to MeeshyTranslationMarkStatus.Unavailable,
    )

    private val vectors: JsonObject = Json.parseToJsonElement(
        generateSequence(File("").absoluteFile) { it.parentFile }
            .map { File(it, "docs/product/kit/K51-MeeshyTranslationMark.vectors.json") }
            .first(File::exists).readText(),
    ).jsonObject

    private fun JsonObject.word(key: String): String = getValue(key).jsonPrimitive.content

    @Test
    fun `le fondu enchaine dure 200 ms et rien en mouvement reduit`() {
        assertThat(resolve().crossfadeMillis).isEqualTo(200)
        assertThat(resolve(reduceMotion = true).crossfadeMillis).isEqualTo(0)
    }

    @Test
    fun `le mode se deduit du booleen de l'hote et l'annonce se passe explicitement`() {
        assertThat(MeeshyTranslationMarkRecipe.resolveMode(null, isShowingOriginal = true)).isEqualTo(MeeshyTranslationMarkMode.Original)
        assertThat(MeeshyTranslationMarkRecipe.resolveMode(null, isShowingOriginal = false)).isEqualTo(MeeshyTranslationMarkMode.Translated)
        assertThat(MeeshyTranslationMarkRecipe.resolveMode(MeeshyTranslationMarkMode.Announce, isShowingOriginal = true))
            .isEqualTo(MeeshyTranslationMarkMode.Announce)
    }

    @Test
    fun `la mention porte le nom de langue donne par l'hote et ne le recompose jamais`() {
        val words = frenchMarkWords()
        assertThat(words.see("français")).isEqualTo("Voir en français")
        assertThat(words.mention(MeeshyTranslationMarkMode.Translated, "de l'italien")).isEqualTo("Traduit de l'italien")
        assertThat(words.mention(MeeshyTranslationMarkMode.Original, "en italien")).isEqualTo("Original en italien")
        assertThat(words.mention(MeeshyTranslationMarkMode.Translated, null)).isEqualTo("Traduit")
        assertThat(words.mention(MeeshyTranslationMarkMode.Original, "")).isEqualTo("Original")
        assertThat(words.toggle(MeeshyTranslationMarkMode.Translated)).isEqualTo("Voir l'original")
        assertThat(words.toggle(MeeshyTranslationMarkMode.Original)).isEqualTo("Voir la traduction")
        assertThat(words.toggleValue(MeeshyTranslationMarkMode.Original)).isEqualTo("original affiché")
        assertThat(words.toggleValue(MeeshyTranslationMarkMode.Translated)).isEqualTo("traduction affichée")
    }

    @Test
    fun `l'action se reduit au glyphe et a son verbe - ni mention ni point meme sur une largeur etroite`() {
        val action = resolve(density = MeeshyTranslationMarkDensity.Action, widthDp = 100f)
        assertThat(action.showsToggle).isTrue()
        assertThat(action.showsMention).isFalse()
        assertThat(action.showsSeparator).isFalse()
        assertThat(action.wrapsToggle).isFalse()
        assertThat(action.tapTargetDp).isEqualTo(44f)
    }
}
