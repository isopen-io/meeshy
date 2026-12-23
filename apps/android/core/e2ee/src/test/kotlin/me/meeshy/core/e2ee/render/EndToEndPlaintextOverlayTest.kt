package me.meeshy.core.e2ee.render

import com.google.common.truth.Truth.assertThat
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeEnvelopeOrigin
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.ApiPostReplyTarget
import me.meeshy.sdk.model.EndToEndSeal
import org.junit.Test

class EndToEndPlaintextOverlayTest {
    private fun served(
        id: String = "m1",
        cid: String? = "cid_1",
        conversationId: String = "c1",
        author: String = "alice",
        replyToId: String? = null,
        messageSource: String? = null,
    ) = ApiMessage(
        id = id, conversationId = conversationId, senderId = "participant_$author", sender = ApiMessageSender(userId = author),
        content = "[Encrypted]", isEncrypted = true, encryptionMode = "e2ee", clientMessageId = cid, replyToId = replyToId,
        messageSource = messageSource,
    )

    private fun readable(
        text: String,
        language: String? = "fr",
        sender: String = "alice",
        conversationId: String? = "c1",
        cid: String? = "cid_1",
        replyTo: String? = null,
    ) = E2eePlaintextEntry.Readable(E2eeContent.compose(text, language, replyTo, conversationId, cid, 1L), sender)

    private fun shown(message: ApiMessage, entries: Map<String, E2eePlaintextEntry>, reader: String = "bob", thread: String = "c1") =
        EndToEndPlaintextOverlay.apply(message, entries, conversationId = thread, readerUserId = reader)

    @Test
    fun anOpenedMessage_showsItsPlaintext_butStaysEndToEnd() {
        val shown = shown(served(), mapOf("m1" to readable("Bonjour")))

        assertThat(shown.content).isEqualTo("Bonjour")
        assertThat(shown.originalLanguage).isEqualTo("fr")
        assertThat(shown.encryptionMode).isEqualTo("e2ee")
        assertThat(shown.isEndToEndSealed).isFalse()
    }

    @Test
    fun myOwnSend_isFoundUnderItsClientId_beforeTheServerIdIsKnown() {
        val mine = served(id = "cid_1", author = "me")
        assertThat(shown(mine, mapOf("cid_1" to readable("envoyé", sender = "me")), reader = "me").content).isEqualTo("envoyé")
    }

    @Test
    fun myOwnSend_acknowledged_isFoundUnderItsClientId() {
        val mine = served(id = "m7", author = "me")
        assertThat(shown(mine, mapOf("cid_1" to readable("envoyé", sender = "me")), reader = "me").content).isEqualTo("envoyé")
    }

    @Test
    fun aForgedMessageInAnotherConversation_reusingMyClientId_staysSealed() {
        val entries = mapOf("cid_1" to E2eePlaintextEntry.Readable(E2eeContent.compose("secret", "fr", null, "c1", "cid_1", 1), "me"))
        val forged = ApiMessage(
            id = "m9", conversationId = "c2", senderId = "mallory", content = "[Encrypted]", clientMessageId = "cid_1",
            isEncrypted = true, encryptionMode = "e2ee",
        )
        assertThat(EndToEndPlaintextOverlay.apply(forged, entries, conversationId = "c2", readerUserId = "me").content).isEqualTo("[Encrypted]")
    }

    @Test
    fun aPeerMessage_isNeverLookedUpUnderItsClientId() {
        val entries = mapOf("cid_1" to readable("secret", sender = "alice"))
        assertThat(shown(served(id = "m9", author = "alice"), entries).isEndToEndSealed).isTrue()
        assertThat(EndToEndPlaintextOverlay.keysOf(served(id = "m9", author = "alice"), readerUserId = "bob")).containsExactly("m9")
    }

    @Test
    fun aPlaintextOfAnotherConversation_staysSealed_evenUnderTheServedId() {
        assertThat(shown(served(), mapOf("m1" to readable("ailleurs", conversationId = "c2"))).isEndToEndSealed).isTrue()
        assertThat(shown(served(), mapOf("m1" to readable("sans conversation", conversationId = null))).isEndToEndSealed).isTrue()
    }

    @Test
    fun aMessageServedInAnotherThread_staysSealed_evenIfItClaimsTheRightConversation() {
        assertThat(shown(served(), mapOf("m1" to readable("Bonjour")), thread = "c2").isEndToEndSealed).isTrue()
    }

    @Test
    fun aPlaintextAuthenticatedFromAnotherAuthor_staysSealed() {
        assertThat(shown(served(author = "mallory"), mapOf("m1" to readable("Bonjour", sender = "alice"))).isEndToEndSealed).isTrue()
    }

    @Test
    fun aMessageWithoutAnnouncedAuthor_staysSealed() {
        val anonymous = served().copy(sender = null, senderId = null)
        assertThat(shown(anonymous, mapOf("m1" to readable("Bonjour"))).isEndToEndSealed).isTrue()
    }

    @Test
    fun aMismatchedClientId_staysSealed() {
        assertThat(shown(served(cid = "cid_2"), mapOf("m1" to readable("Bonjour", cid = "cid_1"))).isEndToEndSealed).isTrue()
    }

    @Test
    fun aMismatchedQuote_staysSealed() {
        assertThat(shown(served(replyToId = "m0"), mapOf("m1" to readable("Bonjour"))).isEndToEndSealed).isTrue()
        assertThat(shown(served(), mapOf("m1" to readable("Bonjour", replyTo = "m0"))).isEndToEndSealed).isTrue()
        assertThat(shown(served(replyToId = "m0"), mapOf("m1" to readable("Bonjour", replyTo = "m0"))).content).isEqualTo("Bonjour")
    }

    private fun answering(story: String?) = E2eePlaintextEntry.Readable(readable("Superbe").content.copy(storyReplyTo = story), "alice")

    /** #26120 — la story citée vient du chiffré : un serveur qui n'en sait rien n'efface pas la citation. */
    @Test
    fun aSealedStoryReply_citesItsStory() {
        val shown = shown(served(), mapOf("m1" to answering("s1")))

        assertThat(shown.content).isEqualTo("Superbe")
        assertThat(shown.storyReplyToId).isEqualTo("s1")
    }

    @Test
    fun aSealedStoryReply_overridesTheStoryTheServerNames() {
        val forged = served().copy(storyReplyToId = "s9", postReplyTo = ApiPostReplyTarget(id = "s9"))

        val shown = shown(forged, mapOf("m1" to answering("s1")))

        assertThat(shown.storyReplyToId).isEqualTo("s1")
        assertThat(shown.postReplyTo).isNull()
    }

    @Test
    fun aContentWithoutSealedStory_keepsTheServedCitation() {
        val served = served().copy(storyReplyToId = "s1", postReplyTo = ApiPostReplyTarget(id = "s1"))

        val shown = shown(served, mapOf("m1" to answering(null)))

        assertThat(shown.storyReplyToId).isEqualTo("s1")
        assertThat(shown.postReplyTo?.id).isEqualTo("s1")
    }

    @Test
    fun aSystemMessage_neverAdoptsAPlaintext() {
        assertThat(shown(served(messageSource = "system"), mapOf("m1" to readable("Bonjour"))).isEndToEndSealed).isTrue()
    }

    /** #18983, #18980 — un message scellé dit POURQUOI, jamais « à lire sur iPhone ». */
    @Test
    fun aSealedMessage_saysWhy() {
        val future = E2eePlaintextEntry.FutureVersion(2, "{}", E2eeEnvelopeOrigin("c1", "alice", 1))

        assertThat(shown(served(), mapOf("m1" to E2eePlaintextEntry.Undecryptable)).endToEndSeal).isEqualTo(EndToEndSeal.UNREADABLE)
        assertThat(shown(served(), mapOf("m1" to future)).endToEndSeal).isEqualTo(EndToEndSeal.UPDATE_REQUIRED)
        assertThat(shown(served(), emptyMap()).endToEndSeal).isEqualTo(EndToEndSeal.PENDING)
        assertThat(shown(served(author = "me"), emptyMap(), reader = "me").endToEndSeal).isEqualTo(EndToEndSeal.OTHER_DEVICE)
    }

    /** #18981 — supprimé pour tous par son auteur authentifié, à SA place : la bulle le dit supprimé ; ailleurs, rien ne change. */
    @Test
    fun aMessageDeletedForEveryone_atItsPlace_rendersDeleted() {
        val deleted = mapOf("m1" to E2eePlaintextEntry.DeletedForEveryone("c1"))

        assertThat(shown(served(), deleted).deletedAt).isNotNull()
        assertThat(shown(served(conversationId = "c2"), deleted, thread = "c2").deletedAt).isNull()
    }

    @Test
    fun anUndecryptableOrUnknownMessage_staysSealed() {
        assertThat(shown(served(), mapOf("m1" to E2eePlaintextEntry.Undecryptable)).isEndToEndSealed).isTrue()
        assertThat(shown(served(), emptyMap()).isEndToEndSealed).isTrue()
    }

    @Test
    fun aPlaintextMessage_isNeverRewritten_evenIfTheVaultHoldsItsId() {
        val clear = ApiMessage(id = "m1", conversationId = "c1", content = "en clair", sender = ApiMessageSender(userId = "alice"))
        assertThat(shown(clear, mapOf("m1" to readable("autre")))).isEqualTo(clear)
    }

    /** #24341 — une ouverture seulement ANNONCÉE ne vide plus le coffre : la projection, elle, ne montre plus rien. */
    @Test
    fun anOpenedViewOnce_neverShowsThePlaintextTheVaultStillHolds() {
        val opened = served().copy(isViewOnce = true, consumedByMe = true)
        val unopened = served().copy(isViewOnce = true, consumedByMe = false)

        assertThat(shown(opened, mapOf("m1" to readable("Bonjour")))).isEqualTo(opened)
        assertThat(shown(unopened, mapOf("m1" to readable("Bonjour"))).content).isEqualTo("Bonjour")
    }

    @Test
    fun aGoneMessage_neverShowsItsPlaintext() {
        val deleted = served().copy(deletedAt = "2026-11-01T10:00:00Z")
        assertThat(shown(deleted, mapOf("m1" to readable("Bonjour"))).content).isEqualTo("[Encrypted]")
    }
}
