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
    fun `les six origines se lisent depuis le fil et une valeur inconnue vaut absente`() {
        assertThat(listOf("captured", "typed", "pasted", "imported", "forwarded", "suggested").map(ContentOrigin::fromWire))
            .containsExactly(
                ContentOrigin.CAPTURED, ContentOrigin.TYPED, ContentOrigin.PASTED,
                ContentOrigin.IMPORTED, ContentOrigin.FORWARDED, ContentOrigin.SUGGESTED,
            ).inOrder()
        assertThat(ContentOrigin.fromWire("scanned")).isNull()
        assertThat(ContentOrigin.fromWire("Captured")).isNull()
        assertThat(ContentOrigin.fromWire(null)).isNull()
    }

    @Test
    fun `capture, frappe et suggestion sont le direct, collage import et transfert sont externes`() {
        assertThat(ContentOrigin.entries.associateWith { it.family }).containsExactly(
            ContentOrigin.CAPTURED, OriginFamily.LIVE,
            ContentOrigin.TYPED, OriginFamily.LIVE,
            ContentOrigin.PASTED, OriginFamily.EXTERNAL,
            ContentOrigin.IMPORTED, OriginFamily.EXTERNAL,
            ContentOrigin.FORWARDED, OriginFamily.EXTERNAL,
            ContentOrigin.SUGGESTED, OriginFamily.LIVE,
        )
    }

    @Test
    fun `un client ne declare jamais forwarded, il declare suggested`() {
        assertThat(ContentOrigin.FORWARDED.declaredWire).isNull()
        assertThat(ContentOrigin.PASTED.declaredWire).isEqualTo("pasted")
        assertThat(ContentOrigin.SUGGESTED.declaredWire).isEqualTo("suggested")
    }

    @Test
    fun `une origine declarable se lit comme parseDeclaredOrigin, forwarded et l'inconnu tombent`() {
        assertThat(listOf("captured", "typed", "pasted", "imported", "suggested").map(ContentOrigin::fromDeclaredWire))
            .containsExactly(
                ContentOrigin.CAPTURED, ContentOrigin.TYPED, ContentOrigin.PASTED, ContentOrigin.IMPORTED, ContentOrigin.SUGGESTED,
            ).inOrder()
        assertThat(ContentOrigin.fromDeclaredWire("forwarded")).isNull()
        assertThat(ContentOrigin.fromDeclaredWire("dictated")).isNull()
        assertThat(ContentOrigin.fromDeclaredWire("Suggested")).isNull()
        assertThat(ContentOrigin.fromDeclaredWire(null)).isNull()
    }

    @Test
    fun `une piece ne declare jamais suggested, ni forwarded`() {
        assertThat(ContentOrigin.SUGGESTED.declaredAttachmentWire).isNull()
        assertThat(ContentOrigin.FORWARDED.declaredAttachmentWire).isNull()
        assertThat(ContentOrigin.entries.mapNotNull { it.declaredAttachmentWire })
            .containsExactly("captured", "typed", "pasted", "imported")
        assertThat(UploadProvenance(ContentOrigin.SUGGESTED).multipartMetadata()).isNull()
        val header = TusUploadMetadata.headerValue(
            fileName = "a.jpg",
            mimeType = "image/jpeg",
            context = TusUploadContext.ATTACHMENT,
            provenance = UploadProvenance(ContentOrigin.SUGGESTED),
        )
        assertThat(header.split(",").map { it.substringBefore(" ") }).doesNotContain("origin")
    }

    @Test
    fun `suggested ne part jamais en clair a cote d'un contenu chiffre de bout en bout, comme originInClear`() {
        assertThat(ContentOrigin.inClear(ContentOrigin.SUGGESTED, endToEnd = true)).isNull()
        assertThat(ContentOrigin.inClear(ContentOrigin.SUGGESTED, endToEnd = false)).isEqualTo(ContentOrigin.SUGGESTED)
        assertThat(ContentOrigin.entries.filter { ContentOrigin.inClear(it, endToEnd = true) == it })
            .containsExactlyElementsIn(ContentOrigin.entries - ContentOrigin.SUGGESTED)
        assertThat(ContentOrigin.inClear(null, endToEnd = true)).isNull()
    }

    @Test
    fun `un texte suggere declare suggested sur le REST et la socket, jamais sur un envoi chiffre de bout en bout`() {
        val context = SendAttemptContext.begin(nowMillis = 0L, effects = MessageEffects(), language = "fr", reusing = "cid_22222222-2222-4222-8222-222222222222")
        val suggested = OutgoingMessage(conversationId = "c1", content = "Avec plaisir", origin = ContentOrigin.SUGGESTED)

        val clear = suggested.wireRequest(context)
        assertThat(clear.origin).isEqualTo("suggested")
        assertThat(SocketSendPayloads.from("c1", clear)!!.body["origin"]?.jsonPrimitive?.content).isEqualTo("suggested")

        assertThat(suggested.wireRequest(context, encryptionMode = "e2ee").origin).isNull()
        val pasted = OutgoingMessage(conversationId = "c1", content = "lien", origin = ContentOrigin.PASTED)
        assertThat(pasted.wireRequest(context, encryptionMode = "e2ee").origin).isEqualTo("pasted")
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
        assertThat(ContentOriginMarker.isExternal("suggested", emptyList())).isFalse()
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
