package me.meeshy.core.e2ee.wire

import com.google.common.truth.Truth.assertThat
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import org.junit.Test

/** #26305 — à côté des enveloppes ne voyagent que des identifiants de blobs opaques et les effets que le serveur applique. */
class LibsignalSendRequestTest {
    private val sealed = E2eeSealedMessage(1, listOf(E2eeOutgoingEnvelope("u2", 1, 7, 3, "AAAA")), emptyList())

    private fun keysOf(request: LibsignalSendRequest) =
        E2eeJson.encodeToJsonElement(LibsignalSendRequest.serializer(), request).jsonObject.keys

    @Test
    fun aTextWithoutEffect_saysNothingMoreThanBefore() {
        assertThat(keysOf(LibsignalSendRequest.of("cid_1", sealed))).containsExactly(
            "clientMessageId", "isEncrypted", "encryptionMode", "encryptionProtocol", "encryptedContent", "encryptionMetadata", "envelopes",
        )
    }

    @Test
    fun aFlame_aBlur_andTheBlobs_travelNextToTheEnvelopes() {
        val effects = MessageEffects(flags = MessageEffectFlags.EPHEMERAL or MessageEffectFlags.BLURRED, ephemeralDuration = 60)

        val request = LibsignalSendRequest.of("cid_1", sealed, attachmentIds = listOf("blob1", "blob2"), effects = effects)

        assertThat(request.attachmentIds).containsExactly("blob1", "blob2").inOrder()
        assertThat(request.ephemeralDuration).isEqualTo(60)
        assertThat(request.isBlurred).isTrue()
        assertThat(request.isViewOnce).isNull()
        assertThat(request.effectFlags).isEqualTo(effects.flags)
    }
}
