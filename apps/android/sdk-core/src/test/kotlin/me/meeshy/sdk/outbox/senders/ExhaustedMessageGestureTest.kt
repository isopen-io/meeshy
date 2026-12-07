package me.meeshy.sdk.outbox.senders

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.conversation.ChatMutationAdmission
import me.meeshy.sdk.conversation.EndToEndRegimeKeeper
import me.meeshy.sdk.conversation.MessageCollaboratorHarness
import me.meeshy.sdk.conversation.MessageMutationsRepository
import me.meeshy.sdk.conversation.MessageRepository
import me.meeshy.sdk.conversation.runHarnessTest
import me.meeshy.sdk.e2ee.EndToEndRegimeLedger
import me.meeshy.sdk.e2ee.PlaintextErasureLedger
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.ApiMessageAttachment
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.CursorPagination
import me.meeshy.sdk.model.MessagesApiResponse
import me.meeshy.sdk.model.outbox.DeletionRefusal
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.api.MessageApi
import me.meeshy.sdk.net.api.MessageChatRestApi
import me.meeshy.sdk.outbox.OutboxChatLanes
import me.meeshy.sdk.outbox.OutboxLanes
import me.meeshy.sdk.outbox.OutboxPlaintextAdmission
import me.meeshy.sdk.outbox.SendFailureClassifier
import me.meeshy.sdk.outbox.SendResult
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.Response

/**
 * #18915 (M1) — a gesture refused for good gives the message back the SERVER's state, read by its id, whatever its
 * place in the thread. The rollbacks used to refresh the conversation, which only reads its recent window: a pin, an
 * edit or a deletion of an older message stayed on screen as accepted, for the author alone, with no end. Each witness
 * looks at the cached ROW once the outbox row is exhausted the way the drainer leaves it, never at a call.
 */
@RunWith(RobolectricTestRunner::class)
class ExhaustedMessageGestureTest {

    private fun message(id: String, at: String, content: String = "texte $id") =
        ApiMessage(id = id, conversationId = CONVERSATION, senderId = "me", content = content, createdAt = at)

    /** The server's truth: m9 alone in the recent window, m1 (older) read only by its id. */
    private fun gateway(served: ApiMessage): MessageApi = mockk {
        coEvery { listConditional(CONVERSATION, any()) } returns
            Response.success(ApiResponse(success = true, data = listOf(message("m9", T9))))
        coEvery { listAfter(CONVERSATION, any(), any()) } returns
            MessagesApiResponse(success = true, data = emptyList(), cursorPagination = CursorPagination(hasMore = false))
        coEvery { listAround(CONVERSATION, served.id, any()) } returns ApiResponse(success = true, data = listOf(served))
    }

    private fun MessageCollaboratorHarness.repository(api: MessageApi) = MessageRepository(
        api,
        mockk(relaxed = true),
        database,
        database.messageDao(),
        database.syncMetaDao(),
        outbox,
        clock,
        regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, database),
    )

    /** The gesture's single outbox row, exhausted as the drainer leaves it before calling `onExhausted`. */
    private suspend fun MessageCollaboratorHarness.exhausted(lane: String, reason: String = "refused for good"): OutboxEntity {
        val row = outbox.deliverable(lane).single()
        outbox.markExhausted(row.cmid, reason)
        return checkNotNull(outbox.row(row.cmid))
    }

    @Test
    fun `a pin refused for good leaves the old message unpinned, as the server has it`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", T1))
        harness.seedSynced(message("m9", T9))
        val api = gateway(served = message("m1", T1))
        val repo = harness.repository(api)
        repo.setPinnedOptimistic("m1", pin = true)
        assertThat(harness.cachedMessage("m1").pinnedAt).isNotNull()

        PinMessageHandler(api, repo, senderJson).onExhausted(harness.exhausted(OutboxLanes.PIN))

        assertThat(harness.cachedMessage("m1").pinnedAt).isNull()
    }

    @Test
    fun `an unpin refused for good leaves the old message pinned, as the server has it`() = runHarnessTest { harness ->
        val pinned = message("m1", T1).copy(pinnedAt = T2)
        harness.seedSynced(pinned)
        harness.seedSynced(message("m9", T9))
        val api = gateway(served = pinned)
        val repo = harness.repository(api)
        repo.setPinnedOptimistic("m1", pin = false)
        assertThat(harness.cachedMessage("m1").pinnedAt).isNull()

        UnpinMessageHandler(api, repo, senderJson).onExhausted(harness.exhausted(OutboxLanes.PIN))

        assertThat(harness.cachedMessage("m1").pinnedAt).isEqualTo(T2)
    }

    @Test
    fun `an edit refused for good gives the message back its server text`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", T1, content = "avant"))
        harness.seedSynced(message("m9", T9))
        val api = gateway(served = message("m1", T1, content = "avant"))
        val repo = harness.repository(api)
        repo.editOptimistic("m1", "après")
        assertThat(harness.cachedMessage("m1").content).isEqualTo("après")

        EditMessageHandler(api, repo, senderJson).onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION)))

        assertThat(harness.cachedMessage("m1").content).isEqualTo("avant")
        assertThat(harness.cachedMessage("m1").isEdited).isFalse()
    }

    @Test
    fun `a deletion refused for good gives the message back its text`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", T1, content = "bonjour"))
        harness.seedSynced(message("m9", T9))
        val api = gateway(served = message("m1", T1, content = "bonjour"))
        val repo = harness.repository(api)
        repo.deleteOptimistic("m1")
        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()

        DeleteMessageHandler(api, repo).onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION)))

        assertThat(harness.cachedMessage("m1").deletedAt).isNull()
        assertThat(harness.cachedMessage("m1").content).isEqualTo("bonjour")
    }

    // — #18953: the four other gestures read the message they touched back by its id, never the conversation's window —

    private fun MessageCollaboratorHarness.mutations(repo: MessageRepository) = MessageMutationsRepository(outbox, repo, senderJson)

    private fun MessageApi.readTheMessageAlone(id: String) {
        coVerify(exactly = 1) { listAround(CONVERSATION, id, any()) }
        coVerify(exactly = 0) { listConditional(any(), any()) }
    }

    @Test
    fun `a hide refused for good gives the old message back its text, read by its id alone`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", T1, content = "bonjour"))
        harness.seedSynced(message("m9", T9))
        val api = gateway(served = message("m1", T1, content = "bonjour"))
        val repo = harness.repository(api)
        harness.mutations(repo).hideForMe(CONVERSATION, "m1")
        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()

        HideForMeHandler(mockk(relaxed = true), repo, senderJson).onExhausted(harness.exhausted(OutboxChatLanes.PERSONAL_HIDING))

        assertThat(harness.cachedMessage("m1").deletedAt).isNull()
        assertThat(harness.cachedMessage("m1").content).isEqualTo("bonjour")
        api.readTheMessageAlone("m1")
    }

    @Test
    fun `a moderation removal refused for good gives the old message back its text, read by its id alone`() =
        runHarnessTest { harness ->
            harness.seedSynced(message("m1", T1, content = "bonjour"))
            harness.seedSynced(message("m9", T9))
            val api = gateway(served = message("m1", T1, content = "bonjour"))
            val repo = harness.repository(api)
            harness.mutations(repo).moderationDelete(CONVERSATION, "m1", "spam")
            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()

            ModerationDeleteHandler(mockk(relaxed = true), repo, senderJson)
                .onExhausted(harness.exhausted(OutboxChatLanes.CONTENT_REMOVAL))

            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
            assertThat(harness.cachedMessage("m1").content).isEqualTo("bonjour")
            api.readTheMessageAlone("m1")
        }

    @Test
    fun `an attachment removal refused for good gives the piece back, its message read by its id alone`() =
        runHarnessTest { harness ->
            val piece = ApiMessageAttachment(id = "a1", mimeType = "image/jpeg", fileUrl = "https://cdn.example/a1.jpg")
            harness.seedSynced(message("m1", T1))
            harness.seedSynced(message("m9", T9))
            val api = gateway(served = message("m1", T1).copy(attachments = listOf(piece)))
            val repo = harness.repository(api)
            harness.mutations(repo).removeAttachment(CONVERSATION, "m1", "a1")

            RemoveAttachmentHandler(mockk(relaxed = true), repo, senderJson)
                .onExhausted(harness.exhausted(OutboxChatLanes.CONTENT_REMOVAL))

            assertThat(harness.cachedMessage("m1").attachments.map { it.id }).containsExactly("a1")
            api.readTheMessageAlone("m1")
        }

    /** The hidden row left the cache with the server's `message:hidden-for-me`: the accepted restore reads it back by its id. */
    @Test
    fun `a restore the server accepts brings the old message back, read by its id alone`() = runHarnessTest { harness ->
        harness.seedSynced(message("m9", T9))
        val api = gateway(served = message("m1", T1, content = "bonjour"))
        val chat = mockk<MessageChatRestApi> {
            coEvery { restoreForMe("m1", any()) } returns ApiResponse(success = true, data = JsonNull)
        }
        val repo = harness.repository(api)
        harness.mutations(repo).restoreForMe(CONVERSATION, "m1")
        val row = harness.outbox.deliverable(OutboxChatLanes.PERSONAL_HIDING).single()

        val result = RestoreForMeHandler(chat, repo, senderJson).send(row)

        assertThat(result).isEqualTo(SendResult.Success)
        assertThat(harness.cachedMessage("m1").content).isEqualTo("bonjour")
        api.readTheMessageAlone("m1")
    }

    @Test
    fun `a hide its restore cancels while still queued gives the message back, read by its id alone`() =
        runHarnessTest { harness ->
            harness.seedSynced(message("m1", T1, content = "bonjour"))
            harness.seedSynced(message("m9", T9))
            val api = gateway(served = message("m1", T1, content = "bonjour"))
            val mutations = harness.mutations(harness.repository(api))
            mutations.hideForMe(CONVERSATION, "m1")

            val admission = mutations.restoreForMe(CONVERSATION, "m1")

            assertThat(admission).isEqualTo(ChatMutationAdmission.CANCELLED_OUT)
            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
            assertThat(harness.cachedMessage("m1").content).isEqualTo("bonjour")
            api.readTheMessageAlone("m1")
        }

    // — #19047, #22341: a refused deletion keeps its tombstone and its plaintext until the server proves something — a copy
    //   served alive, the gateway's word that the message is gone, or a refusal it served once it found the message alive —

    private fun sealed(id: String, at: String) =
        message(id, at, content = "[Encrypted]").copy(isEncrypted = true, encryptionMode = "e2ee")

    private fun MessageCollaboratorHarness.erasures() = PlaintextErasureLedger(database, clock) { "me" }

    private suspend fun PlaintextErasureLedger.keys(): List<String> = pending("me", 100).flatMap { it.messageKeys("me") }

    private fun MessageCollaboratorHarness.repository(api: MessageApi, erasures: PlaintextErasureLedger) = MessageRepository(
        api,
        mockk(relaxed = true),
        database,
        database.messageDao(),
        database.syncMetaDao(),
        outbox,
        clock,
        regime = EndToEndRegimeKeeper(EndToEndRegimeLedger.None, database),
        erasures = erasures,
    )

    /** Around an id it no longer knows, the gateway serves its newest page instead: the message is not in it. */
    private fun gatewayAnswering(around: String, vararg page: ApiMessage): MessageApi = mockk {
        coEvery { listAround(CONVERSATION, around, any()) } returns ApiResponse(success = true, data = page.toList())
    }

    @Test
    fun `a deletion the gateway refused as gone, of a message its page no longer serves, stays deleted, and its plaintext erasure is recorded`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            harness.seedSynced(sealed("m9", T9))
            val erasures = harness.erasures()
            val repo = harness.repository(gatewayAnswering("m1", sealed("m9", T9)), erasures)
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo)
                .onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = "Refused: HTTP 404 MESSAGE_NOT_FOUND"))

            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
            assertThat(harness.cachedMessage("m1").content).isEmpty()
            assertThat(erasures.keys()).containsExactly("m1")
        }

    /**
     * Audit D1 (#22316) — a moderator's deletion of another's message is refused for want of a reason (`400
     * MODERATION_REASON_REQUIRED`, served once the gateway FOUND the message alive), and the page the gateway serves under the
     * history floor does not carry it: « absent » is no proof of deletion, the refusal that just proved the message alive gives it
     * back, and its plaintext stays in the vault — an erasure is irreversible.
     */
    @Test
    fun `a deletion refused once the gateway found the message alive, whose read back is a page without it, gives it back and erases nothing`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            harness.seedSynced(sealed("m9", T9))
            val erasures = harness.erasures()
            val repo = harness.repository(gatewayAnswering("m1", sealed("m9", T9)), erasures)
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(
                harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = "Refused: HTTP 400 MODERATION_REASON_REQUIRED"),
            )

            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
            assertThat(erasures.keys()).isEmpty()
        }

    /** #13790 — the signal channel an end-to-end conversation requires is refused once the message was found: it exists. */
    @Test
    fun `a deletion refused for the signal channel, whose read back is a page without the message, gives it back and erases nothing`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            harness.seedSynced(sealed("m9", T9))
            val erasures = harness.erasures()
            val repo = harness.repository(gatewayAnswering("m1", sealed("m9", T9)), erasures)
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(
                harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = OutboxPlaintextAdmission.REASON_SIGNAL_CHANNEL_REQUIRED),
            )

            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
            assertThat(erasures.keys()).isEmpty()
        }

    /**
     * #22423 — even a refusal that proved the message alive gives nothing back on a read that never answered: the read of the next
     * session may still serve it WHOLE, where a give-back now would leave it empty (the optimistic deletion emptied it).
     */
    @Test
    fun `a deletion refused for the signal channel whose read back fails stays deleted, and erases nothing`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", T1))
        val erasures = harness.erasures()
        val api = mockk<MessageApi> { coEvery { listAround(CONVERSATION, "m1", any()) } throws IOException("offline") }
        val repo = harness.repository(api, erasures)
        repo.deleteOptimistic("m1")

        DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(
            harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = OutboxPlaintextAdmission.REASON_SIGNAL_CHANNEL_REQUIRED),
        )

        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
        assertThat(erasures.keys()).isEmpty()
    }

    /**
     * A 403 the auth middleware codes (`REGISTERED_USER_REQUIRED`) is answered BEFORE the route reads the message: it proves
     * nothing of it, and a page without the message may as well mean it is gone — the tombstone and the plaintext stay.
     */
    @Test
    fun `a deletion refused by a code answered before the message was read, whose read back is a page without it, stays deleted`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            harness.seedSynced(sealed("m9", T9))
            val erasures = harness.erasures()
            val repo = harness.repository(gatewayAnswering("m1", sealed("m9", T9)), erasures)
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(
                harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = "Refused: HTTP 403 REGISTERED_USER_REQUIRED"),
            )

            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
            assertThat(erasures.keys()).isEmpty()
        }

    /** Audit A6 — the word « gone » is the gateway's CODE: a 410 coded for another reason erases nothing, and proves nothing. */
    @Test
    fun `a deletion refused in 410 coded for another reason, whose read back fails, stays deleted and erases nothing`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            val erasures = harness.erasures()
            val api = mockk<MessageApi> { coEvery { listAround(CONVERSATION, "m1", any()) } throws IOException("offline") }
            val repo = harness.repository(api, erasures)
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo)
                .onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = "Refused: HTTP 410 CONVERSATION_CLOSED"))

            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
            assertThat(erasures.keys()).isEmpty()
        }

    /**
     * Audit 3, constat 1 — the gateway in production (« current » below; `dev` too before #22475) answers the DELETE of a message
     * it already deleted with a 404 WITHOUT a code (`services/gateway/src/routes/messages-writes.ts`, `findFirst({ id, deletedAt: null })` then
     * `sendNotFound(reply, 'Message non trouvé')`): `ApiCall` codes it `HTTP_404`, the classifier retries it, and the row exhausts
     * on « Transient delivery failure ». The read back does not serve the message (the list filters `deletedAt: null`). An answer
     * lost after the server applied the deletion, a deletion made from another device, a moderator who deleted first: the
     * message stays deleted — given back, its sealed plaintext would come back in clear from the vault.
     */
    @Test
    fun `a deletion the current gateway already applied, whose answer was lost, stays deleted`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", T1))
        harness.seedSynced(sealed("m9", T9))
        val erasures = harness.erasures()
        val repo = harness.repository(gatewayAnswering("m1", sealed("m9", T9)), erasures)
        repo.deleteOptimistic("m1")

        DeleteMessageHandler(mockk(relaxed = true), repo)
            .onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = "Transient delivery failure"))

        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
    }

    /** The link that makes the case above possible: the current gateway's 404 on a deletion never reads as « gone ». */
    @Test
    fun `the current gateway's codeless 404 on a deletion is transient, and its exhaustion never reads as gone`() {
        val refusal = ApiError(message = "Message non trouvé", code = "HTTP_404", httpStatus = 404)

        assertThat(SendFailureClassifier.classify(refusal)).isEqualTo(SendResult.TransientFailure)
        assertThat(SendFailureClassifier.refusedAsGone("Transient delivery failure")).isFalse()
    }

    /**
     * The witness of `dev` « a deletion refused in 410 of a message the server no longer serves stays deleted, and its plaintext
     * erasure is recorded », replayed with its ORIGINAL reason (« refused for good »: no word of the gateway). It fell on the lot
     * (audit 3, constat 1): the bubble came back alive. Its « erasure recorded » half falls with #22341 and ADR-038 — a page
     * without the message is no proof of deletion, and an erasure is irreversible: the plaintext waits in the vault for a proof.
     */
    @Test
    fun `a deletion refused for good of a message the server no longer serves stays deleted, its plaintext kept until a proof`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            harness.seedSynced(sealed("m9", T9))
            val erasures = harness.erasures()
            val repo = harness.repository(gatewayAnswering("m1", sealed("m9", T9)), erasures)
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION)))

            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
            assertThat(harness.cachedMessage("m1").content).isEmpty()
            assertThat(erasures.keys()).isEmpty()
        }

    /**
     * Audit 3, constat 6 — a newer deletion of the same message still waits in the queue: the tombstone the message carries is
     * its own. The drainer's settlement of the older row neither reads nor lifts it, and marks the old row settled.
     */
    @Test
    fun `an exhausted deletion leaves the tombstone of another deletion of the same message still in the queue`() =
        runHarnessTest { harness ->
            harness.seedSynced(message("m1", T1, content = "bonjour"))
            val api = gateway(served = message("m1", T1, content = "bonjour"))
            val repo = harness.repository(api)
            repo.deleteOptimistic("m1")
            repo.deleteOptimistic("m1")
            val older = harness.outbox.deliverable(OutboxLanes.forMessage(CONVERSATION)).first()
            harness.outbox.markExhausted(older.cmid, "Transient delivery failure")
            val marks = SyncMetaRefusedDeletionMarks(harness.database.syncMetaDao(), harness.clock)

            DeleteMessageHandler(api, repo, settledMarks = marks).onExhausted(checkNotNull(harness.outbox.row(older.cmid)))

            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
            coVerify(exactly = 0) { api.listAround(any(), any(), any()) }
            assertThat(marks.isSettled(older.cmid)).isTrue()
        }

    @Test
    fun `a deletion refused of a message the server still serves gives it back, and erases nothing`() = runHarnessTest { harness ->
        harness.seedSynced(sealed("m1", T1))
        harness.seedSynced(sealed("m9", T9))
        val erasures = harness.erasures()
        val repo = harness.repository(gatewayAnswering("m1", sealed("m1", T1)), erasures)
        repo.deleteOptimistic("m1")

        DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION)))

        assertThat(harness.cachedMessage("m1").deletedAt).isNull()
        assertThat(erasures.keys()).isEmpty()
    }

    /**
     * The read back asks the server with the tombstone still in place: the plaintext of a message deleted on the device
     * never shows again, not even for the time of the read — it comes back only once the server serves the message.
     */
    @Test
    fun `the tombstone holds while the server is asked, and a deleted message never shows during the read back`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            harness.seedSynced(sealed("m9", T9))
            var deletedWhileAsked: Boolean? = null
            val api = mockk<MessageApi> {
                coEvery { listAround(CONVERSATION, "m1", any()) } coAnswers {
                    deletedWhileAsked = harness.cachedMessage("m1").deletedAt != null
                    ApiResponse(success = true, data = listOf(sealed("m9", T9)))
                }
            }
            val repo = harness.repository(api, harness.erasures())
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo).onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION)))

            assertThat(deletedWhileAsked).isTrue()
        }

    /**
     * A 404 or a 410 answered by the gateway already said the target is gone: a read back that proves nothing neither
     * brings it back nor leaves its plaintext in the vault — the gateway's word is the proof (audit A6).
     */
    @Test
    fun `a deletion refused in 404 whose read back fails stays deleted, and its plaintext erasure is recorded`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            val erasures = harness.erasures()
            val api = mockk<MessageApi> { coEvery { listAround(CONVERSATION, "m1", any()) } throws IOException("offline") }
            val repo = harness.repository(api, erasures)
            repo.deleteOptimistic("m1")

            DeleteMessageHandler(mockk(relaxed = true), repo)
                .onExhausted(harness.exhausted(OutboxLanes.forMessage(CONVERSATION), reason = "Refused: HTTP 404 MESSAGE_NOT_FOUND"))

            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
            assertThat(erasures.keys()).containsExactly("m1")
        }

    /**
     * Audit A1 — the settlement starts once the row is EXHAUSTED, and nothing replayed it: interrupted (the worker stopped)
     * while the server was asked, it left a LIVE message « deleted » for good, since no served copy lifts a local tombstone
     * once its deletion left the queue. It runs out of reach of cancellation, its read bounded in time; a read that never
     * answered proves nothing (#22423), so the row is left for the replay, whose read gives the live message back WHOLE.
     */
    @Test
    fun `a refused deletion interrupted while the server is asked is left for the replay, which gives the live message back`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            val asked = CompletableDeferred<Unit>()
            val api = mockk<MessageApi> {
                coEvery { listAround(CONVERSATION, "m1", any()) } coAnswers {
                    asked.complete(Unit)
                    awaitCancellation()
                }
            }
            val repo = harness.repository(api, harness.erasures())
            repo.deleteOptimistic("m1")
            val row = harness.exhausted(OutboxLanes.forMessage(CONVERSATION))

            coroutineScope {
                val settling = launch(Dispatchers.Default) { repo.settleRefusedDeletion(CONVERSATION, "m1", readBackBudgetMillis = 100) }
                asked.await()
                settling.cancelAndJoin()
            }
            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()

            coEvery { api.listAround(CONVERSATION, "m1", any()) } returns ApiResponse(success = true, data = listOf(sealed("m1", T1)))
            val marks = SyncMetaRefusedDeletionMarks(harness.database.syncMetaDao(), harness.clock)
            DeleteMessageHandler(mockk(relaxed = true), repo, settledMarks = marks).replaySettlement(row)

            assertThat(harness.cachedMessage("m1").deletedAt).isNull()
        }

    /**
     * #22423 — a read that never answered proves nothing: the drainer gives nothing back blindly (it came back alive and EMPTY,
     * the optimistic deletion having emptied it), erases nothing, and leaves the row unmarked for the replay of the next session.
     */
    @Test
    fun `a deletion refused whose read back fails proves nothing, so it stays deleted, erases nothing and waits for the replay`() =
        runHarnessTest { harness ->
            harness.seedSynced(sealed("m1", T1))
            val erasures = harness.erasures()
            val api = mockk<MessageApi> { coEvery { listAround(CONVERSATION, "m1", any()) } throws IOException("offline") }
            val repo = harness.repository(api, erasures)
            repo.deleteOptimistic("m1")
            val row = harness.exhausted(OutboxLanes.forMessage(CONVERSATION))
            val marks = SyncMetaRefusedDeletionMarks(harness.database.syncMetaDao(), harness.clock)

            DeleteMessageHandler(mockk(relaxed = true), repo, settledMarks = marks).onExhausted(row)

            assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
            assertThat(erasures.keys()).isEmpty()
            assertThat(marks.isSettled(row.cmid)).isFalse()
        }

    /** #22423 — the read back answers later than its budget: the message is never handed back as a live empty bubble. */
    @Test
    fun `a refused deletion whose read back outlasts its budget is never given back empty`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", T1, content = "bonjour"))
        val api = mockk<MessageApi> { coEvery { listAround(CONVERSATION, "m1", any()) } coAnswers { awaitCancellation() } }
        val repo = harness.repository(api)
        repo.deleteOptimistic("m1")
        harness.exhausted(OutboxLanes.forMessage(CONVERSATION))

        val decided = repo.settleRefusedDeletion(CONVERSATION, "m1", readBackBudgetMillis = 100)

        assertThat(decided).isFalse()
        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
    }

    /** #22423 — not even the refusal that just proved the message alive gives it back on a read that outlasted its budget. */
    @Test
    fun `a refusal that proved the message alive gives nothing back on a read that outlasts its budget`() = runHarnessTest { harness ->
        harness.seedSynced(message("m1", T1, content = "bonjour"))
        val api = mockk<MessageApi> { coEvery { listAround(CONVERSATION, "m1", any()) } coAnswers { awaitCancellation() } }
        val repo = harness.repository(api)
        repo.deleteOptimistic("m1")
        harness.exhausted(OutboxLanes.forMessage(CONVERSATION))

        val decided = repo.settleRefusedDeletion(
            CONVERSATION,
            "m1",
            refusal = DeletionRefusal.ALIVE,
            refusalIsFresh = true,
            readBackBudgetMillis = 100,
        )

        assertThat(decided).isFalse()
        assertThat(harness.cachedMessage("m1").deletedAt).isNotNull()
    }

    private companion object {
        const val CONVERSATION = "c1"
        const val T1 = "2026-06-01T10:00:00Z"
        const val T2 = "2026-06-01T11:00:00Z"
        const val T9 = "2026-06-01T19:00:00Z"
    }
}
