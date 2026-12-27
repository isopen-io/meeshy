package me.meeshy.sdk.model

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.Json
import org.junit.Test

class MessageStickerTest {
    private val json = Json { ignoreUnknownKeys = true }

    private fun decode(raw: String): MessageSticker = json.decodeFromString(MessageStickerSerializer, raw)

    @Test
    fun `la forme du fil se decode telle quelle`() {
        val sticker = decode("""{"templateId":"love.heartFrame","slots":{"caption":"Toi"},"animation":"heartbeat","emoji":"❤️"}""")
        assertThat(sticker.templateId).isEqualTo("love.heartFrame")
        assertThat(sticker.slots).containsExactly("caption", "Toi")
        assertThat(sticker.animation).isEqualTo(StickerAnimation.HEARTBEAT)
        assertThat(sticker.emoji).isEqualTo("❤️")
    }

    @Test
    fun `une animation inconnue vaut null sans faire tomber le sticker`() {
        val sticker = decode("""{"templateId":"love.heartFrame","animation":"venu-du-futur","emoji":"❤️"}""")
        assertThat(sticker.animation).isNull()
        assertThat(sticker.isRenderable).isTrue()
    }

    @Test
    fun `slots absent vaut vide`() {
        assertThat(decode("""{"emoji":"❤️"}""").slots).isEmpty()
    }

    @Test
    fun `l encodage omet les null et les slots vides`() {
        val encoded = json.encodeToString(MessageStickerSerializer, MessageSticker(emoji = "❤️"))
        assertThat(encoded).isEqualTo("""{"emoji":"❤️"}""")
    }

    @Test
    fun `aller retour a l identique`() {
        val sticker = MessageSticker("mee.mee-coucou", mapOf("a" to "b"), StickerAnimation.HEARTBEAT, "👋", null)
        assertThat(decode(json.encodeToString(MessageStickerSerializer, sticker))).isEqualTo(sticker)
    }

    @Test
    fun `sans gabarit ni emoji rien a peindre mais un sticker de bibliotheque voyage`() {
        assertThat(MessageSticker().isRenderable).isFalse()
        assertThat(MessageSticker(templateId = "", emoji = "").ifRenderable).isNull()
        assertThat(MessageSticker(stickerId = "a".repeat(24)).ifWireWorthy).isNotNull()
        assertThat(MessageSticker().ifWireWorthy).isNull()
    }

    @Test
    fun `un descripteur de pack ou de Mee se garde tel quel`() {
        assertThat(decode("""{"templateId":"pack.mee.coucou","emoji":"👋"}""").templateId).isEqualTo("pack.mee.coucou")
        assertThat(decode("""{"templateId":"mee.mee-coucou"}""").isRenderable).isTrue()
    }

    private val gif = """{"kind":"provider","provider":"klipy","media":"gif","slug":"chat-qui-danse","title":"Chat qui danse","width":320,"height":240}"""

    @Test
    fun `un message garde la reference du media d un fournisseur, et la re-encode telle quelle`() {
        val message = Json { ignoreUnknownKeys = true }.decodeFromString(ApiMessage.serializer(), """{"id":"m1","conversationId":"c1","sticker":{"ref":$gif}}""")

        val sticker = message.servedSticker!!
        assertThat(sticker.providerMedia?.slug).isEqualTo("chat-qui-danse")
        assertThat(sticker.isRenderable).isFalse()
        assertThat(decode(json.encodeToString(MessageStickerSerializer, sticker))).isEqualTo(sticker)
    }

    @Test
    fun `la reference pliee dans les metadonnees se lit aussi`() {
        val message = Json { ignoreUnknownKeys = true }.decodeFromString(ApiMessage.serializer(), """{"id":"m1","conversationId":"c1","metadata":{"sticker":{"ref":$gif}}}""")

        assertThat(message.servedSticker?.providerMedia?.title).isEqualTo("Chat qui danse")
    }

    @Test
    fun `une reference illisible ne fait pas voyager un sticker vide`() {
        assertThat(decode("""{"ref":{"kind":"provider","provider":"inconnu","media":"gif","slug":"a","title":"","width":1,"height":1}}""").ifWireWorthy).isNull()
        assertThat(decode("""{"ref":{"kind":"venu-du-futur"}}""").ifWireWorthy).isNull()
    }
}
