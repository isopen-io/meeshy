package me.meeshy.sdk.model.scene

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.double
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import me.meeshy.sdk.model.PostType
import me.meeshy.sdk.model.sticker.StickerTemplateCatalog
import me.meeshy.sdk.model.sticker.StickerTemplateFamily
import me.meeshy.sdk.testutil.SharedFixtures
import me.meeshy.sdk.testutil.stringOrNull
import org.junit.Test

/**
 * Les formes d'un lien (#26804), les variantes d'une mention (#26805) et la carte d'une publication (#26806), rejouées sur
 * `packages/shared/fixtures/scene-sticker/scene-sticker.vectors.json` — le fichier que le TypeScript et le Swift rejouent aussi.
 */
class SceneStickerVectorParityTest {

    private val root: JsonObject = SharedFixtures.root(FIXTURE)

    private fun cases(key: String): List<JsonObject> =
        (root[key] ?: error("$FIXTURE : clé « $key » absente")).jsonArray.map { it.jsonObject }.also {
            assertWithMessage("$key : une boucle vide ne passe pas").that(it).isNotEmpty()
        }

    private fun JsonObject.label(): String = stringOrNull("_label") ?: stringOrNull("id") ?: stringOrNull("input") ?: toString()

    private fun JsonObject.required(key: String): String = stringOrNull(key) ?: error("$FIXTURE : « $key » absent de $this")

    private fun JsonObject.slots(key: String = "slots"): Map<String, String> = this[key]!!.jsonObject.mapValues { it.value.jsonPrimitive.content }

    private fun JsonObject.look(): SceneMentionLook = this["look"]!!.jsonObject.let { look ->
        SceneMentionLook(
            textStyle = look.stringOrNull("textStyle"),
            textColor = look.stringOrNull("textColor"),
            backgroundHex = look.stringOrNull("backgroundHex"),
            frameShape = look.stringOrNull("frameShape"),
            frameBorderWidth = look["frameBorderWidth"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.doubleOrNull,
            frameBorderColor = look.stringOrNull("frameBorderColor"),
            textEffect = look.stringOrNull("textEffect"),
        )
    }

    @Test
    fun `les cles du fichier sont celles que ce temoin rejoue`() {
        assertThat(root.keys).containsExactly(
            "linkStyles", "nextLinkStyle", "typedLinks", "content", "contentSlots", "mentionVariants", "mentionCycle", "contentCard",
            "linkTitles", "linkPosedScale",
        )
    }

    @Test
    fun `les formes d un lien sont celles de la loi, dans le meme ordre`() {
        val styles = root["linkStyles"]!!.jsonArray.map { it.jsonPrimitive.content }
        assertThat(SceneLinkStyle.ordered).containsExactlyElementsIn(styles).inOrder()
        assertThat(StickerTemplateCatalog.templates(StickerTemplateFamily.LINK).map { it.id }).containsExactlyElementsIn(styles).inOrder()
    }

    @Test
    fun `la forme suivante d un lien`() {
        cases("nextLinkStyle").forEach { case ->
            assertWithMessage(case.label()).that(SceneLinkStyle.next(case.stringOrNull("input").orEmpty())).isEqualTo(case.required("expected"))
        }
    }

    @Test
    fun `un texte tape est un lien, ou reste un texte`() {
        cases("typedLinks").forEach { case ->
            val expected = case["expected"]?.takeUnless { it is JsonNull }?.jsonObject
                ?.let { SceneTypedLink(url = it.required("url"), host = it.required("host")) }
            assertWithMessage(case.label()).that(SceneLink.fromText(case["input"]!!.jsonPrimitive.contentOrNull.orEmpty())).isEqualTo(expected)
        }
    }

    @Test
    fun `le titre qu un lien montre`() {
        cases("linkTitles").forEach { case ->
            assertWithMessage(case.label()).that(SceneLinkFace.of(case.slots()).title).isEqualTo(case.stringOrNull("expected"))
        }
    }

    @Test
    fun `l echelle a laquelle un lien se pose`() {
        cases("linkPosedScale").forEach { case ->
            val expected = case["expected"]!!.jsonPrimitive.double
            assertWithMessage(case.label()).that(SceneLinkPose.scale(case.slots())).isWithin(1e-6).of(expected)
        }
    }

    @Test
    fun `la publication dont un sticker montre la carte`() {
        cases("content").forEach { case ->
            val expected = case["expected"]?.takeUnless { it is JsonNull }?.jsonObject
                ?.let { SceneContentRef(postId = it.required("postId"), type = PostType.valueOf(it.required("type"))) }
            val templateId = case.stringOrNull("templateId").orEmpty()
            assertWithMessage(case.label()).that(SceneContentCard.of(templateId, case.slots())).isEqualTo(expected)
        }
    }

    @Test
    fun `une autre forme designe la meme publication sans en montrer la carte`() {
        val slots = mapOf("linkUrl" to "https://meeshy.me/post/66f0c0ffee0000000000c0de", "linkContent" to "POST")
        assertThat(SceneContentCard.of("link.pill", slots)).isNull()
        assertThat(SceneContentCard.isContentLink(slots)).isTrue()
        assertThat(SceneContentCard.isContentLink(slots - "linkContent")).isFalse()
    }

    @Test
    fun `les emplacements d une carte ne portent que l adresse`() {
        cases("contentSlots").forEach { case ->
            val slots = SceneContentCard.slots(
                origin = case.required("origin"),
                type = PostType.valueOf(case.required("type")),
                postId = case.required("postId"),
            )
            assertWithMessage(case.label()).that(slots).isEqualTo(case.slots("expected"))
        }
    }

    @Test
    fun `les variantes d une mention sont celles de la loi, dans le meme ordre`() {
        val expected = cases("mentionVariants").map { SceneMentionVariant(it.required("id"), it.look()) }
        assertThat(SceneMentionVariant.ordered).containsExactlyElementsIn(expected).inOrder()
    }

    @Test
    fun `la variante portee et la suivante`() {
        cases("mentionCycle").forEach { case ->
            val look = case.look()
            assertWithMessage(case.label()).that(SceneMentionVariant.of(look)?.id).isEqualTo(case.stringOrNull("variant"))
            assertWithMessage(case.label()).that(SceneMentionVariant.next(look).id).isEqualTo(case.required("next"))
        }
    }

    @Test
    fun `la taille de la carte est celle de la loi`() {
        val card = root["contentCard"]!!.jsonObject.mapValues { it.value.jsonPrimitive.double }
        assertThat(
            mapOf(
                "designSide" to SceneContentCard.DESIGN_SIDE,
                "width" to SceneContentCard.WIDTH,
                "coverHeight" to SceneContentCard.COVER_HEIGHT,
                "height" to SceneContentCard.HEIGHT,
                "cornerRadius" to SceneContentCard.CORNER_RADIUS,
                "padding" to SceneContentCard.PADDING,
                "descriptionFontSize" to SceneContentCard.DESCRIPTION_FONT_SIZE,
                "descriptionLineHeight" to SceneContentCard.DESCRIPTION_LINE_HEIGHT,
                "descriptionLines" to SceneContentCard.DESCRIPTION_LINES.toDouble(),
                "rowGap" to SceneContentCard.ROW_GAP,
                "countFontSize" to SceneContentCard.COUNT_FONT_SIZE,
                "countLineHeight" to SceneContentCard.COUNT_LINE_HEIGHT,
            ),
        ).isEqualTo(card)
    }

    private companion object {
        const val FIXTURE = "scene-sticker/scene-sticker.vectors.json"
    }
}
