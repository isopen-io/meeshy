package me.meeshy.sdk.conversation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.e2ee.InMemoryEndToEndRegimeLedger
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiMessageSender
import me.meeshy.sdk.model.AttachmentReactionUpdateEvent
import me.meeshy.sdk.model.MessageConsumedEvent
import me.meeshy.sdk.model.MessageHiddenForMeEvent
import me.meeshy.sdk.model.MessagePinChanged
import me.meeshy.sdk.model.MessageRemoved
import me.meeshy.sdk.model.MessageViewOncePurgedEvent
import me.meeshy.sdk.model.PersonalMessageVisibilityRef
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #24341 (iso iOS #13060) — le coffre E2EE est la seule copie d'un clair : ce que la passerelle ANNONCE (supprimé pour
 * tous, échu, masqué pour moi, vue unique ouverte ou purgée) MASQUE la ligne et n'inscrit aucun effacement. Seuls un
 * signal chiffré authentifié ([MessageDeltaApplier.applyAuthenticated]) et un geste de cet appareil l'inscrivent dans la
 * file DURABLE (#14633, #14655). Mes envois y sont rangés sous leur `cid_` en plus de l'id servi ; celui d'un pair, jamais
 * sous son `cid_` (un serveur compromis pourrait le reprendre). Une épingle annoncée en clair n'atteint pas une ligne
 * chiffrée de bout en bout.
 */
@RunWith(RobolectricTestRunner::class)
class MessageDeltaApplierPlaintextErasureTest {

    private class Recorded(harness: MessageCollaboratorHarness) {
        val ledger = PlaintextErasureLedger(harness.database, harness.clock) { "me" }

        suspend fun keys(): List<String> = ledger.pending("me", 100).flatMap { it.messageKeys("me") }
    }

    private fun applier(harness: MessageCollaboratorHarness, recorded: Recorded, sealedConversations: Set<String> = emptySet()) =
        MessageDeltaApplier(
            harness.database, harness.updater, harness.clock, erasures = recorded.ledger,
            regime = InMemoryEndToEndRegimeLedger().apply { sealedConversations.forEach { learn(it) } },
        )

    private fun clear(id: String) =
        ApiMessage(id = id, conversationId = "c1", content = "en clair", senderId = "alice", createdAt = "2026-11-01T09:00:00Z")

    private fun sealed(id: String, author: String, cid: String? = null) = ApiMessage(
        id = id, conversationId = "c1", senderId = "p_$author", sender = ApiMessageSender(userId = author),
        content = "[Encrypted]", isEncrypted = true, encryptionMode = "e2ee", clientMessageId = cid,
        createdAt = "2026-11-01T09:00:00Z",
    )

    @Test
    fun `a deletion announced by the server masks the row and leaves the plaintext in the vault`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice"))
        val eraser = Recorded(harness)

        applier(harness, eraser).apply(MessageRemoved("m1", "c1", "2026-11-01T10:00:00Z"), viewerId = "me")

        assertThat(harness.cachedMessage("m1").deletedAt).isEqualTo("2026-11-01T10:00:00Z")
        assertThat(eraser.keys()).isEmpty()
    }

    @Test
    fun `an expiry announced by the server removes the row and leaves the plaintext in the vault`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice"))
        val eraser = Recorded(harness)
        val applier = applier(harness, eraser)

        applier.apply(MessageRemoved("m1", "c1", expired = true), viewerId = "me")
        applier.apply(MessageRemoved("m9", "c1", expired = true), viewerId = "me")

        assertThat(harness.database.messageDao().find("m1")).isNull()
        assertThat(eraser.keys()).isEmpty()
    }

    @Test
    fun `a view once the server announces as opened by me seals the row and leaves the plaintext in the vault`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice").copy(isViewOnce = true))
        val eraser = Recorded(harness)

        applier(harness, eraser).apply(MessageConsumedEvent("m1", "c1", userId = "me", viewOnceCount = 1), viewerId = "me")

        assertThat(harness.cachedMessage("m1").consumedByMe).isTrue()
        assertThat(eraser.keys()).isEmpty()
    }

    @Test
    fun `a view once the server announces as purged leaves the plaintext in the vault`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice").copy(isViewOnce = true))
        val eraser = Recorded(harness)

        applier(harness, eraser).apply(MessageViewOncePurgedEvent("m1", "c1"), viewerId = "me")

        assertThat(harness.cachedMessage("m1").content).isEmpty()
        assertThat(eraser.keys()).isEmpty()
    }

    /** #24493 (E2) — `message:hidden-for-me` n'est signé par personne : la ligne scellée reste, avec ou sans son mode. */
    @Test
    fun `a personal hide announced by the server keeps a sealed row and leaves the plaintext in the vault`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m2", author = "alice"))
        harness.seedSynced(sealed("m3", author = "alice").copy(encryptionMode = null))
        val eraser = Recorded(harness)

        applier(harness, eraser).apply(
            MessageHiddenForMeEvent(
                userId = "me",
                messages = listOf(PersonalMessageVisibilityRef("m2", "c1"), PersonalMessageVisibilityRef("m3", "c1"), PersonalMessageVisibilityRef("unknown", "c1")),
            ),
            viewerId = "me",
        )

        assertThat(harness.cachedMessage("m2").content).isEqualTo("[Encrypted]")
        assertThat(harness.cachedMessage("m3").content).isEqualTo("[Encrypted]")
        assertThat(eraser.keys()).isEmpty()
    }

    /** Une ligne écrite avant l'activation, dans une conversation apprise chiffrée, reste elle aussi ; la conversation servie par l'annonce ne décide de rien. */
    @Test
    fun `a personal hide announced by the server keeps every row of a conversation learned end to end`() = runHarnessTest { harness ->
        harness.seedSynced(clear("m1"))
        val eraser = Recorded(harness)

        applier(harness, eraser, sealedConversations = setOf("c1")).apply(
            MessageHiddenForMeEvent(userId = "me", messages = listOf(PersonalMessageVisibilityRef("m1", "ailleurs"))), viewerId = "me",
        )

        assertThat(harness.cachedMessage("m1").content).isEqualTo("en clair")
        assertThat(eraser.keys()).isEmpty()
    }

    @Test
    fun `a personal hide announced by the server still removes a row in clear`() = runHarnessTest { harness ->
        harness.seedSynced(clear("m1"))
        harness.seedSynced(sealed("m2", author = "alice"))

        applier(harness, Recorded(harness)).apply(
            MessageHiddenForMeEvent(userId = "me", messages = listOf(PersonalMessageVisibilityRef("m1", "c1"), PersonalMessageVisibilityRef("m2", "c1"))),
            viewerId = "me",
        )

        assertThat(harness.database.messageDao().find("m1")).isNull()
        assertThat(harness.database.messageDao().find("m2")).isNotNull()
    }

    /** #24493 (M3) — dans une conversation apprise chiffrée, l'épingle et la réaction de pièce annoncées en clair n'atteignent aucune ligne. */
    @Test
    fun `a pin and a piece reaction announced in clear never reach a row of a conversation learned end to end`() = runHarnessTest { harness ->
        harness.seedSynced(clear("m1").copy(attachments = listOf(ApiMessageAttachment(id = "a1"))))
        val applier = applier(harness, Recorded(harness), sealedConversations = setOf("c1"))
        val pinned = MessagePinChanged("m1", "c1", pinned = true, pinnedAt = "2026-11-01T10:00:00Z", pinnedBy = "alice")

        applier.apply(pinned, viewerId = "me")
        applier.apply(
            AttachmentReactionUpdateEvent(attachmentId = "a1", messageId = "m1", conversationId = "ailleurs", userId = "alice", emoji = "💔", action = "add", reactionSummary = mapOf("💔" to 1)),
            viewerId = "me",
        )

        assertThat(harness.cachedMessage("m1").pinnedAt).isNull()
        assertThat(harness.cachedMessage("m1").attachments.single().reactionSummary).isNull()

        applier.applyAuthenticated(pinned, viewerId = "me")
        assertThat(harness.cachedMessage("m1").pinnedAt).isEqualTo("2026-11-01T10:00:00Z")
    }

    @Test
    fun `an authenticated deletion of my message erases its served and client ids`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "me", cid = "cid_1"))
        val eraser = Recorded(harness)

        applier(harness, eraser).applyAuthenticated(MessageRemoved("m1", "c1", "2026-11-01T10:00:00Z"), viewerId = "me")

        assertThat(eraser.keys()).containsExactly("m1", "cid_1")
    }

    @Test
    fun `an authenticated deletion of a peer message erases its served id only`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m2", author = "alice", cid = "cid_x"))
        val eraser = Recorded(harness)

        applier(harness, eraser).applyAuthenticated(MessageRemoved("m2", "c1", "2026-11-01T10:00:00Z"), viewerId = "me")

        assertThat(eraser.keys()).containsExactly("m2")
    }

    @Test
    fun `an authenticated opening by one of my devices erases the plaintext, another reader's does not`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice").copy(isViewOnce = true))
        val eraser = Recorded(harness)
        val applier = applier(harness, eraser)

        applier.applyAuthenticated(MessageConsumedEvent("m1", "c1", userId = "carol", viewOnceCount = 1), viewerId = "me")
        assertThat(eraser.keys()).isEmpty()

        applier.applyAuthenticated(MessageConsumedEvent("m1", "c1", userId = "me", viewOnceCount = 2), viewerId = "me")
        assertThat(eraser.keys()).containsExactly("m1")
    }

    /** #24343 — supprimée pour tous par son auteur authentifié, une vue unique déjà ouverte se dit « supprimée », comme sur iOS. */
    @Test
    fun `an opened view once deleted for everyone by its author reads deleted, an announced deletion keeps it opened`() = runHarnessTest { harness ->
        val opened = sealed("m1", author = "alice").copy(isViewOnce = true, consumedByMe = true, content = "")
        harness.seedSynced(opened)
        harness.seedSynced(opened.copy(id = "m2"))
        val applier = applier(harness, Recorded(harness))

        applier.applyAuthenticated(MessageRemoved("m1", "c1", "2026-11-01T10:00:00Z"), viewerId = "me")
        applier.apply(MessageRemoved("m2", "c1", "2026-11-01T10:00:00Z"), viewerId = "me")

        assertThat(harness.cachedMessage("m1").deletedAt).isEqualTo("2026-11-01T10:00:00Z")
        assertThat(harness.cachedMessage("m2").deletedAt).isNull()
        assertThat(harness.cachedMessage("m2").consumedByMe).isTrue()
    }

    @Test
    fun `a pin announced in clear never reaches an end to end row, an authenticated one does`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice"))
        val applier = applier(harness, Recorded(harness))
        val pinned = MessagePinChanged("m1", "c1", pinned = true, pinnedAt = "2026-11-01T10:00:00Z", pinnedBy = "alice")

        applier.apply(pinned, viewerId = "me")
        assertThat(harness.cachedMessage("m1").pinnedAt).isNull()

        applier.applyAuthenticated(pinned, viewerId = "me")
        assertThat(harness.cachedMessage("m1").pinnedAt).isEqualTo("2026-11-01T10:00:00Z")
        assertThat(harness.cachedMessage("m1").pinnedBy).isEqualTo("alice")
    }

    /** C2 — la passerelle sert la ligne scellée SANS son mode : `isEncrypted` suffit, comme pour le coffre. */
    @Test
    fun `a pin announced in clear never reaches a sealed row served without its mode`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice").copy(encryptionMode = null))

        applier(harness, Recorded(harness)).apply(
            MessagePinChanged("m1", "c1", pinned = true, pinnedAt = "2026-11-01T10:00:00Z", pinnedBy = "alice"), viewerId = "me",
        )

        assertThat(harness.cachedMessage("m1").pinnedAt).isNull()
    }

    /** M1 — une réaction de PIÈCE annoncée en clair n'atteint pas une ligne scellée, avec ou sans mode ; une ligne en clair la reçoit. */
    @Test
    fun `a piece reaction announced in clear never reaches a sealed row, it still reaches a row in clear`() = runHarnessTest { harness ->
        val piece = ApiMessageAttachment(id = "a1")
        harness.seedSynced(sealed("m1", author = "alice").copy(attachments = listOf(piece)))
        harness.seedSynced(sealed("m2", author = "alice").copy(encryptionMode = null, attachments = listOf(piece)))
        harness.seedSynced(ApiMessage(id = "m3", conversationId = "c1", content = "clair", senderId = "alice", createdAt = "2026-11-01T09:00:00Z", attachments = listOf(piece)))
        val applier = applier(harness, Recorded(harness))

        listOf("m1", "m2", "m3").forEach { id ->
            applier.apply(
                AttachmentReactionUpdateEvent(attachmentId = "a1", messageId = id, conversationId = "c1", userId = "alice", emoji = "💔", action = "add", reactionSummary = mapOf("💔" to 1)),
                viewerId = "me",
            )
        }

        assertThat(harness.cachedMessage("m1").attachments.single().reactionSummary).isNull()
        assertThat(harness.cachedMessage("m2").attachments.single().reactionSummary).isNull()
        assertThat(harness.cachedMessage("m3").attachments.single().reactionSummary).containsExactly("💔", 1)
    }

    @Test
    fun `a pin announced in clear still reaches a row in clear`() = runHarnessTest { harness ->
        harness.seedSynced(ApiMessage(id = "m1", conversationId = "c1", content = "en clair", senderId = "me", createdAt = "2026-11-01T09:00:00Z"))

        applier(harness, Recorded(harness)).apply(
            MessagePinChanged("m1", "c1", pinned = true, pinnedAt = "2026-11-01T10:00:00Z", pinnedBy = "alice"), viewerId = "me",
        )

        assertThat(harness.cachedMessage("m1").pinnedAt).isEqualTo("2026-11-01T10:00:00Z")
    }

    @Test
    fun `a view once closed here and a local after-read expiry erase the plaintext`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "alice").copy(isViewOnce = true))
        harness.seedSynced(sealed("m3", author = "alice"))
        val eraser = Recorded(harness)
        val applier = applier(harness, eraser)

        applier.erasePlaintexts(listOf("m1"))
        applier.expireLocally(listOf("m3"))

        assertThat(eraser.keys()).containsExactly("m1", "m3")
    }

    @Test
    fun `my message expired locally erases its client id too, without any viewer named`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", author = "me", cid = "cid_1"))
        val eraser = Recorded(harness)

        applier(harness, eraser).expireLocally(listOf("m1"))

        assertThat(eraser.keys()).containsExactly("m1", "cid_1")
        assertThat(harness.database.messageDao().find("m1")).isNull()
    }

    @Test
    fun `a message sent in clear records nothing`() = runHarnessTest { harness ->
        harness.seedSynced(ApiMessage(id = "m1", conversationId = "c1", content = "en clair", senderId = "me", createdAt = "2026-11-01T09:00:00Z"))
        val eraser = Recorded(harness)

        applier(harness, eraser).applyAuthenticated(MessageRemoved("m1", "c1", "2026-11-01T10:00:00Z"), viewerId = "me")

        assertThat(eraser.keys()).isEmpty()
    }
}
