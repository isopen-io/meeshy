package me.meeshy.sdk.model.appearance

import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import me.meeshy.sdk.model.ConversationCommonSettings
import me.meeshy.sdk.testutil.SharedFixtures
import me.meeshy.sdk.testutil.stringList
import me.meeshy.sdk.testutil.stringOrNull
import org.junit.Test

/**
 * Le fond d'une conversation, pour moi ou pour tous (#26356), rejoué sur le MÊME fichier que TypeScript et Swift,
 * `packages/shared/fixtures/conversation-background.vectors.json`.
 */
class ConversationBackgroundVectorsTest {

    private val root: JsonObject = SharedFixtures.root("conversation-background.vectors.json")

    private val catalog = AppearanceCatalog.decode(AppearanceFixtures.embeddedCatalogText())

    private fun cases(key: String): List<JsonObject> = root.getValue(key).jsonArray.map { it.jsonObject }

    @Test
    fun `les limites d un fichier de fond sont celles de la loi partagee`() {
        val limits = root.getValue("limits").jsonObject
        assertThat(BackgroundMediaLimits.IMAGE_MAX_BYTES).isEqualTo(limits.getValue("imageMaxBytes").jsonPrimitive.long)
        assertThat(BackgroundMediaLimits.VIDEO_MAX_BYTES).isEqualTo(limits.getValue("videoMaxBytes").jsonPrimitive.long)
        assertThat(BackgroundMediaLimits.VIDEO_MAX_DURATION_MS).isEqualTo(limits.getValue("videoMaxDurationMs").jsonPrimitive.long)
        assertThat(BackgroundMediaLimits.IMAGE_TYPES).containsExactlyElementsIn(limits.stringList("imageTypes"))
        assertThat(BackgroundMediaLimits.VIDEO_TYPES).containsExactlyElementsIn(limits.stringList("videoTypes"))
    }

    @Test
    fun `le fond peint est le mien, sinon celui de tous, sinon celui du type`() {
        val vectors = cases("elected")
        assertThat(vectors.size).isAtLeast(12)
        vectors.forEach { vector ->
            val personal = ConversationBackground.read(vector["personal"]) ?: ConversationBackground.Signature
            assertWithMessage(vector.stringOrNull("_label"))
                .that(ConversationBackground.elect(personal, SharedConversationBackground.read(vector["shared"])))
                .isEqualTo(ConversationBackground.read(vector.getValue("expected")))
        }
    }

    @Test
    fun `qui regle ce qui est commun, et ce qu il peut poser comme fond`() {
        val vectors = cases("rights")
        assertThat(vectors.size).isAtLeast(20)
        vectors.forEach { vector ->
            val expected = vector.getValue("expected").jsonObject
            val reader = reader(vector.getValue("input").jsonObject)
            assertWithMessage(vector.stringOrNull("_label"))
                .that(ConversationCommonSettings.mayChange(reader)).isEqualTo(expected.getValue("common").jsonPrimitive.boolean)
            assertWithMessage(vector.stringOrNull("_label"))
                .that(ConversationCommonSettings.sharedBackgroundScope(reader).name.lowercase()).isEqualTo(expected.stringOrNull("background"))
        }
    }

    @Test
    fun `un fichier est admis ou refuse comme par la loi partagee`() {
        val vectors = cases("media")
        assertThat(vectors.size).isAtLeast(15)
        vectors.forEach { vector ->
            val input = vector.getValue("input").jsonObject
            val refusal = BackgroundMediaLimits.refusal(
                mimeType = input.stringOrNull("mimeType").orEmpty(),
                bytes = input.getValue("bytes").jsonPrimitive.long,
                durationMs = input["durationMs"]?.takeUnless { it is JsonNull }?.jsonPrimitive?.longOrNull,
            )
            assertWithMessage(vector.stringOrNull("_label")).that(refusal?.wire).isEqualTo(vector.stringOrNull("expected"))
        }
    }

    @Test
    fun `la Signature choisie par dessus un fond commun se range en modele`() {
        val vectors = cases("explicitSignature")
        assertThat(vectors.size).isAtLeast(6)
        vectors.forEach { vector ->
            assertWithMessage(vector.stringOrNull("conversationType"))
                .that(catalog.explicitSignature(vector.stringOrNull("conversationType")))
                .isEqualTo(ConversationBackground.read(vector.getValue("expected")))
        }
    }

    @Test
    fun `un fond commun porte son voile et son flou jusqu au fil`() {
        val shared = SharedConversationBackground.read(
            Json.parseToJsonElement("""{"v":1,"background":{"kind":"video","attachmentId":"v1","veil":0.95,"blur":99}}"""),
        )
        assertThat(shared).isEqualTo(ConversationBackground.Video("v1", ConversationBackground.PHOTO_VEIL_MAX, ConversationBackground.PHOTO_BLUR_MAX))
    }

    private fun reader(input: JsonObject) = ConversationCommonSettings.Reader(
        conversationType = input.stringOrNull("conversationType"),
        conversationRole = input.stringOrNull("conversationRole"),
        platformRole = input.stringOrNull("platformRole"),
        isLivingMember = input.getValue("isLivingMember").jsonPrimitive.boolean,
        blocked = input.getValue("blocked").jsonPrimitive.boolean,
        encryptionMode = input.stringOrNull("encryptionMode"),
        peerLevel = input.stringOrNull("peerLevel"),
    )
}
