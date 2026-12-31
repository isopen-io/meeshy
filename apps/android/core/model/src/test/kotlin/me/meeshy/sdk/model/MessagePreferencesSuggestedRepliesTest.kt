package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Test

/**
 * Le réglage des réponses suggérées (D4 #22886, #22911) vit dans le bloc `message` des préférences, synchronisé entre les
 * appareils de la personne : activé par défaut, et un document qui ne le nomme pas (ancien client, ancien serveur) vaut
 * « activé ».
 */
class MessagePreferencesSuggestedRepliesTest {

    private val codec = PreferenceCategoryCodecs.message

    private fun parse(raw: String): JsonElement = Json.parseToJsonElement(raw)

    @Test
    fun `suggested replies are on by default and a block that does not name them keeps them on`() {
        assertThat(MessagePreferences().suggestedRepliesEnabled).isTrue()
        assertThat(codec.decode(parse("""{"sendOnEnter":false}""")).suggestedRepliesEnabled).isTrue()
        assertThat(codec.fromStorage(null).suggestedRepliesEnabled).isTrue()
    }

    @Test
    fun `a block that turns them off is read as off and is no longer an unknown key`() {
        val block = codec.decode(parse("""{"suggestedRepliesEnabled":false,"sendOnEnter":false}"""))

        assertThat(block.suggestedRepliesEnabled).isFalse()
        assertThat(block.sendOnEnter).isFalse()
        assertThat(block.extras).doesNotContainKey("suggestedRepliesEnabled")
    }

    @Test
    fun `a value of the wrong type falls back to on without emptying its neighbours`() {
        val block = codec.decode(parse("""{"suggestedRepliesEnabled":"no","linkPreviewEnabled":false}"""))

        assertThat(block.suggestedRepliesEnabled).isTrue()
        assertThat(block.linkPreviewEnabled).isFalse()
    }

    @Test
    fun `the choice travels in the PATCH body and survives a restart`() {
        val off = MessagePreferences(suggestedRepliesEnabled = false)

        assertThat(codec.snapshot(off)["suggestedRepliesEnabled"]).isEqualTo(JsonPrimitive(false))
        assertThat(codec.snapshot(MessagePreferences())["suggestedRepliesEnabled"]).isEqualTo(JsonPrimitive(true))
        assertThat(codec.fromStorage(codec.storageValue(off))).isEqualTo(off)
    }

    @Test
    fun `the choice served by another device wins over the local block`() {
        val local = MessagePreferences(suggestedRepliesEnabled = true)
        val served = codec.decode(parse("""{"suggestedRepliesEnabled":false}"""))

        assertThat(codec.mergeServed(local, served).suggestedRepliesEnabled).isFalse()
    }
}
