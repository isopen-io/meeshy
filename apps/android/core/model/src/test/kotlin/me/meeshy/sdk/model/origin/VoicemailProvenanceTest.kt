package me.meeshy.sdk.model.origin

import com.google.common.truth.Truth.assertThat
import java.util.Base64
import kotlinx.serialization.json.Json
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.AudioKind
import me.meeshy.sdk.model.ContentOrigin
import me.meeshy.sdk.model.composer.PendingAttachment
import me.meeshy.sdk.model.composer.PendingAttachmentType
import me.meeshy.sdk.model.media.AudioCaptureProvenance
import me.meeshy.sdk.model.media.TusCheckpointKey
import me.meeshy.sdk.model.media.TusUploadContext
import me.meeshy.sdk.model.media.TusUploadMetadata
import me.meeshy.sdk.model.media.UploadProvenance
import org.junit.Test

class VoicemailProvenanceTest {

    private val callId = "507f1f77bcf86cd799439011"
    private val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false }

    private fun tusPairs(provenance: UploadProvenance): Map<String, String> =
        TusUploadMetadata.headerValue(
            fileName = "a.m4a",
            mimeType = "audio/mp4",
            context = TusUploadContext.ATTACHMENT,
            provenance = provenance,
        ).split(",").associate { it.substringBefore(" ") to String(Base64.getDecoder().decode(it.substringAfter(" "))) }

    @Test
    fun `une messagerie nomme son appel en metadata multipart`() {
        assertThat(AudioCaptureProvenance.voicemail(callId).multipartMetadata()).isEqualTo(
            """{"origin":"captured","audioKind":"voicemail","voicemailCallId":"$callId","capturedInApp":true}""",
        )
    }

    @Test
    fun `une messagerie nomme son appel en TUS sous voicemailcallid`() {
        val pairs = tusPairs(AudioCaptureProvenance.voicemail(callId))
        assertThat(pairs["audiokind"]).isEqualTo("voicemail")
        assertThat(pairs["voicemailcallid"]).isEqualTo(callId)
    }

    @Test
    fun `un vocal ordinaire ou un appel vide ne declarent aucun appel`() {
        val voice = UploadProvenance(ContentOrigin.CAPTURED, AudioKind.VOICE, voicemailCallId = callId)
        assertThat(voice.declaredVoicemailCallId).isNull()
        assertThat(voice.multipartMetadata()).doesNotContain("voicemailCallId")
        assertThat(tusPairs(voice)).doesNotContainKey("voicemailcallid")
        assertThat(AudioCaptureProvenance.voicemail("  ").declaredVoicemailCallId).isNull()
    }

    @Test
    fun `une session TUS ouverte pour un autre appel ne sert pas cette messagerie`() {
        val first = TusCheckpointKey.ofContent("d", TusUploadContext.ATTACHMENT, provenance = AudioCaptureProvenance.voicemail(callId))
        val other = TusCheckpointKey.ofContent("d", TusUploadContext.ATTACHMENT, provenance = AudioCaptureProvenance.voicemail("507f1f77bcf86cd799439012"))
        assertThat(first).isNotEqualTo(other)
    }

    @Test
    fun `une piece en attente garde l'appel de sa messagerie jusqu'au televersement`() {
        val pending = PendingAttachment(
            id = "p1",
            type = PendingAttachmentType.forMime("audio/mp4"),
            fileName = "voice.m4a",
            origin = ContentOrigin.CAPTURED,
            audioKind = AudioKind.VOICEMAIL,
            voicemailCallId = callId,
        )
        assertThat(pending.provenance.declaredVoicemailCallId).isEqualTo(callId)
    }

    @Test
    fun `la piece servie dit l'appel admis, et un type inattendu vaut absent`() {
        val admitted = json.decodeFromString(
            ApiMessageAttachment.serializer(),
            """{"id":"a1","audioKind":"voicemail","voicemailCallId":"$callId"}""",
        )
        assertThat(admitted.voicemailCallId).isEqualTo(callId)
        val odd = json.decodeFromString(ApiMessageAttachment.serializer(), """{"id":"a1","voicemailCallId":{"x":1}}""")
        assertThat(odd.voicemailCallId).isNull()
        val legacy = json.decodeFromString(ApiMessageAttachment.serializer(), """{"id":"a1"}""")
        assertThat(legacy.voicemailCallId).isNull()
    }
}
