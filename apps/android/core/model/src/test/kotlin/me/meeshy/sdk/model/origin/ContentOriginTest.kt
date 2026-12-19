package me.meeshy.sdk.model.origin

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.ContentOriginMarker
import me.meeshy.sdk.model.OriginFamily
import me.meeshy.sdk.model.SendMessageRequest
import me.meeshy.sdk.model.media.TusUploadContext
import me.meeshy.sdk.model.media.TusUploadMetadata
import me.meeshy.sdk.model.media.UploadProvenance
import me.meeshy.sdk.model.send.OutgoingMessage
import me.meeshy.sdk.model.send.SendAttemptContext
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.showsExternalOrigin
import me.meeshy.sdk.model.socket.SocketSendPayloads
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Test
import java.util.Base64

class ContentOriginTest {

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
        explicitNulls = false
        coerceInputValues = true
    }

    @Test
    fun `les cinq origines se lisent depuis le fil et une valeur inconnue vaut absente`() {
        assertThat(listOf("captured", "typed", "pasted", "imported", "forwarded").map(ContentOrigin::fromWire))
            .containsExactly(
                ContentOrigin.CAPTURED, ContentOrigin.TYPED, ContentOrigin.PASTED,
                ContentOrigin.IMPORTED, ContentOrigin.FORWARDED,
            ).inOrder()
        assertThat(ContentOrigin.fromWire("scanned")).isNull()
        assertThat(ContentOrigin.fromWire("Captured")).isNull()
        assertThat(ContentOrigin.fromWire(null)).isNull()
    }

    @Test
    fun `capture et frappe sont le direct, collage import et transfert sont externes`() {
        assertThat(ContentOrigin.entries.associateWith { it.family }).containsExactly(
            ContentOrigin.CAPTURED, OriginFamily.LIVE,
            ContentOrigin.TYPED, OriginFamily.LIVE,
            ContentOrigin.PASTED, OriginFamily.EXTERNAL,
            ContentOrigin.IMPORTED, OriginFamily.EXTERNAL,
            ContentOrigin.FORWARDED, OriginFamily.EXTERNAL,
        )
    }

    @Test
    fun `un client ne declare jamais forwarded`() {
        assertThat(ContentOrigin.FORWARDED.declaredWire).isNull()
        assertThat(ContentOrigin.PASTED.declaredWire).isEqualTo("pasted")
    }

    @Test
    fun `les quatre natures d'audio se lisent et une inconnue vaut absente`() {
        assertThat(listOf("voice", "file", "talkie", "voicemail").map(AudioKind::fromWire))
            .containsExactly(AudioKind.VOICE, AudioKind.FILE, AudioKind.TALKIE, AudioKind.VOICEMAIL).inOrder()
        assertThat(AudioKind.fromWire("podcast")).isNull()
    }

    @Test
    fun `le marqueur ne se pose que sur l'externe et jamais sans origine`() {
        assertThat(ContentOriginMarker.isExternal("typed", emptyList())).isFalse()
        assertThat(ContentOriginMarker.isExternal("captured", listOf("captured"))).isFalse()
        assertThat(ContentOriginMarker.isExternal(null, emptyList())).isFalse()
        assertThat(ContentOriginMarker.isExternal("scanned", listOf(null))).isFalse()
        assertThat(ContentOriginMarker.isExternal("pasted", emptyList())).isTrue()
        assertThat(ContentOriginMarker.isExternal(null, listOf("imported"))).isTrue()
        assertThat(ContentOriginMarker.isExternal("typed", listOf("captured", "forwarded"))).isTrue()
    }

    @Test
    fun `l'origine du message et de ses pieces se decode de facon tolerante`() {
        val served = json.decodeFromString<ApiMessage>(
            """{"id":"m1","conversationId":"c1","origin":"pasted","attachments":[{"id":"a1","origin":"imported","audioKind":"file"}]}""",
        )
        assertThat(served.origin).isEqualTo("pasted")
        assertThat(served.attachments.single().origin).isEqualTo("imported")
        assertThat(served.attachments.single().audioKind).isEqualTo("file")
        assertThat(served.showsExternalOrigin).isTrue()

        val odd = json.decodeFromString<ApiMessage>(
            """{"id":"m2","conversationId":"c1","content":"ok","origin":{"x":1},"attachments":[{"id":"a2","origin":[1],"audioKind":{}}]}""",
        )
        assertThat(odd.content).isEqualTo("ok")
        assertThat(odd.origin).isNull()
        assertThat(odd.attachments.single().id).isEqualTo("a2")
        assertThat(odd.attachments.single().origin).isNull()
        assertThat(odd.showsExternalOrigin).isFalse()

        val legacy = json.decodeFromString<ApiMessage>("""{"id":"m3","conversationId":"c1"}""")
        assertThat(legacy.origin).isNull()
        assertThat(legacy.showsExternalOrigin).isFalse()
    }

    @Test
    fun `du direct partout reste nu`() {
        val message = ApiMessage(id = "m", conversationId = "c", origin = "typed", attachments = listOf(ApiMessageAttachment(id = "a", origin = "captured")))
        assertThat(message.showsExternalOrigin).isFalse()
    }

    @Test
    fun `l'envoi declare l'origine du texte sur le REST et la socket, jamais forwarded`() {
        val context = SendAttemptContext.begin(nowMillis = 0L, effects = MessageEffects(), language = "fr", reusing = "cid_11111111-1111-4111-8111-111111111111")
        val pasted = OutgoingMessage(conversationId = "c1", content = "lien", origin = ContentOrigin.PASTED).wireRequest(context)
        assertThat(pasted.origin).isEqualTo("pasted")
        assertThat(SocketSendPayloads.from("c1", pasted)!!.body["origin"]?.jsonPrimitive?.content).isEqualTo("pasted")

        val forwarded = OutgoingMessage(conversationId = "c1", content = "x", origin = ContentOrigin.FORWARDED).wireRequest(context)
        assertThat(forwarded.origin).isNull()

        val unknown = OutgoingMessage(conversationId = "c1", content = "x").wireRequest(context)
        val encoded = Json { encodeDefaults = false; explicitNulls = false }.encodeToString(unknown)
        assertThat(encoded).doesNotContain("\"origin\"")
        assertThat(SocketSendPayloads.from("c1", unknown)!!.body.containsKey("origin")).isFalse()
    }

    @Test
    fun `une ancienne ligne d'outbox sans origine se relit`() {
        val request = json.decodeFromString<SendMessageRequest>(
            """{"content":"x","originalLanguage":"fr","clientMessageId":"cid_1"}""",
        )
        assertThat(request.origin).isNull()
    }

    @Test
    fun `la provenance d'une piece se declare en metadata multipart, capturedInApp vrai exactement pour une capture`() {
        assertThat(UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICE).multipartMetadata())
            .isEqualTo("""{"origin":"captured","audioKind":"voice","capturedInApp":true}""")
        assertThat(UploadProvenance(ContentOrigin.IMPORTED).multipartMetadata()).isEqualTo("""{"origin":"imported"}""")
        assertThat(UploadProvenance(ContentOrigin.FORWARDED).multipartMetadata()).isNull()
        assertThat(UploadProvenance.NONE.multipartMetadata()).isNull()
    }

    @Test
    fun `la provenance d'une piece se declare en TUS sous origin et audiokind`() {
        val header = TusUploadMetadata.headerValue(
            fileName = "a.m4a",
            mimeType = "audio/mp4",
            context = TusUploadContext.ATTACHMENT,
            provenance = UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICE),
        )
        val pairs = header.split(",").associate { it.substringBefore(" ") to String(Base64.getDecoder().decode(it.substringAfter(" "))) }
        assertThat(pairs["origin"]).isEqualTo("captured")
        assertThat(pairs["audiokind"]).isEqualTo("voice")
        assertThat(pairs["capturedinapp"]).isEqualTo("true")

        val bare = TusUploadMetadata.headerValue(fileName = "a.jpg", mimeType = "image/jpeg", context = TusUploadContext.POST)
        assertThat(bare.split(",").map { it.substringBefore(" ") }).containsNoneOf("origin", "audiokind")
    }
}
