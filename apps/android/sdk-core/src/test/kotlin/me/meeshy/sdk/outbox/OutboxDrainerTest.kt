package me.meeshy.sdk.outbox

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.OutboxEntity
import me.meeshy.sdk.media.MediaLocationRefusal
import me.meeshy.sdk.media.MediaLoss
import me.meeshy.sdk.media.MediaOnlineOnly
import me.meeshy.sdk.media.MediaRefusal
import me.meeshy.sdk.media.MediaServerUnavailable
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.api.CreateStoryRequest
import me.meeshy.sdk.story.PublishMediaWriteBack
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class OutboxDrainerTest {

    private lateinit var db: MeeshyDatabase
    private lateinit var outbox: OutboxRepository

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(
            ApplicationProvider.getApplicationContext(),
            MeeshyDatabase::class.java,
        ).allowMainThreadQueries().build()
        outbox = OutboxRepository(db, db.outboxDao())
    }

    @After
    fun tearDown() {
        db.close()
    }

    private val lane = OutboxLanes.forMessage("c1")

    private suspend fun enqueueSend(cmid: String) {
        outbox.enqueue(
            OutboxMutation(OutboxKind.SEND_MESSAGE, lane, targetId = cmid, payload = "{}", cmid = cmid),
        )
    }

    private suspend fun enqueueOn(
        cmid: String,
        rowLane: String,
        dependsOn: Set<String> = emptySet(),
    ) {
        outbox.enqueue(
            OutboxMutation(
                OutboxKind.SEND_MESSAGE,
                rowLane,
                targetId = cmid,
                payload = "{}",
                dependsOn = dependsOn,
                cmid = cmid,
            ),
        )
    }

    private fun drainer(sender: MutationSender) =
        OutboxDrainer(outbox, mapOf(OutboxKind.SEND_MESSAGE to sender))

    @Test
    fun `drainLane delivers every pending row on success`() = runTest {
        enqueueSend("m1")
        enqueueSend("m2")

        val report = drainer { SendResult.Success }.drainLane(lane)

        assertThat(report.delivered).isEqualTo(2)
        assertThat(outbox.observeAll().first()).isEmpty()
    }

    @Test
    fun `drainLane stops the lane on a transient failure to preserve FIFO`() = runTest {
        enqueueSend("m1")
        enqueueSend("m2")
        var calls = 0

        val report = drainer { calls++; SendResult.TransientFailure }.drainLane(lane)

        assertThat(report.stoppedOnTransientFailure).isTrue()
        assertThat(calls).isEqualTo(1)
        assertThat(outbox.observeAll().first().map { it.cmid }).containsExactly("m1", "m2")
    }

    @Test
    fun `drainLane exhausts a permanently-failed row and continues`() = runTest {
        enqueueSend("m1")
        enqueueSend("m2")

        val report = drainer { row ->
            if (row.cmid == "m1") SendResult.PermanentFailure("rejected") else SendResult.Success
        }.drainLane(lane)

        assertThat(report.exhausted).isEqualTo(1)
        assertThat(report.delivered).isEqualTo(1)
        assertThat(outbox.observeAll().first().single().cmid).isEqualTo("m1")
        assertThat(outbox.observeAll().first().single().stateEnum).isEqualTo(OutboxState.EXHAUSTED)
    }

    @Test
    fun `drainLane exhausts a row whose kind has no sender`() = runTest {
        enqueueSend("m1")

        val report = OutboxDrainer(outbox, emptyMap()).drainLane(lane)

        assertThat(report.exhausted).isEqualTo(1)
        assertThat(outbox.observeAll().first().single().stateEnum).isEqualTo(OutboxState.EXHAUSTED)
    }

    @Test
    fun `drainLane reports every exhausted row through onExhausted`() = runTest {
        enqueueSend("m1")
        enqueueSend("m2")
        val exhaustedCmids = mutableListOf<String>()

        OutboxDrainer(
            outbox,
            mapOf(
                OutboxKind.SEND_MESSAGE to MutationSender { row ->
                    if (row.cmid == "m1") SendResult.PermanentFailure("rejected") else SendResult.Success
                },
            ),
            onExhausted = { exhaustedCmids += it.cmid },
        ).drainLane(lane)

        assertThat(exhaustedCmids).containsExactly("m1")
    }

    @Test
    fun `drainLane holds a dependent while its prerequisite is still pending`() = runTest {
        val media = OutboxLanes.MEDIA
        val story = OutboxLanes.STORY
        enqueueOn("upload", media)
        enqueueOn("publish", story, dependsOn = setOf("upload"))
        var calls = 0

        val report = drainer { calls++; SendResult.Success }.drainLane(story)

        assertThat(report.stoppedOnBlockedDependency).isTrue()
        assertThat(report.stoppedOnTransientFailure).isFalse()
        assertThat(report.delivered).isEqualTo(0)
        assertThat(calls).isEqualTo(0)
        assertThat(outbox.stateOf("publish")).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `drainLane holds a dependent while its prerequisite is inflight`() = runTest {
        val media = OutboxLanes.MEDIA
        val story = OutboxLanes.STORY
        enqueueOn("upload", media)
        outbox.markInflight("upload")
        enqueueOn("publish", story, dependsOn = setOf("upload"))

        val report = drainer { SendResult.Success }.drainLane(story)

        assertThat(report.stoppedOnBlockedDependency).isTrue()
        assertThat(outbox.stateOf("publish")).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `drainLane delivers a dependent once its prerequisite has succeeded`() = runTest {
        val media = OutboxLanes.MEDIA
        val story = OutboxLanes.STORY
        enqueueOn("upload", media)
        outbox.markSucceeded("upload")
        enqueueOn("publish", story, dependsOn = setOf("upload"))

        val report = drainer { SendResult.Success }.drainLane(story)

        assertThat(report.stoppedOnBlockedDependency).isFalse()
        assertThat(report.delivered).isEqualTo(1)
        assertThat(outbox.stateOf("publish")).isNull()
    }

    @Test
    fun `drainLane cascade-exhausts a dependent whose prerequisite exhausted`() = runTest {
        val media = OutboxLanes.MEDIA
        val story = OutboxLanes.STORY
        enqueueOn("upload", media)
        outbox.markExhausted("upload", "upload failed")
        enqueueOn("publish", story, dependsOn = setOf("upload"))
        val exhaustedCmids = mutableListOf<String>()

        val report = OutboxDrainer(
            outbox,
            mapOf(OutboxKind.SEND_MESSAGE to MutationSender { SendResult.Success }),
            onExhausted = { exhaustedCmids += it.cmid },
        ).drainLane(story)

        assertThat(report.exhausted).isEqualTo(1)
        assertThat(report.delivered).isEqualTo(0)
        assertThat(exhaustedCmids).containsExactly("publish")
        assertThat(outbox.stateOf("publish")).isEqualTo(OutboxState.EXHAUSTED)
    }

    @Test
    fun `a dependent of an upload refused for its location carries that reason, the row handed to onExhausted too`() = runTest {
        enqueueOn("upload", OutboxLanes.MEDIA)
        outbox.markExhausted("upload", MediaLocationRefusal.REASON)
        enqueueOn("other", OutboxLanes.MEDIA)
        outbox.markExhausted("other", "upload failed")
        enqueueOn("send", lane, dependsOn = setOf("other", "upload"))
        enqueueOn("plain", lane, dependsOn = setOf("other"))
        val handed = mutableMapOf<String, String?>()

        OutboxDrainer(
            outbox,
            mapOf(OutboxKind.SEND_MESSAGE to MutationSender { SendResult.Success }),
            onExhausted = { handed[it.cmid] = it.lastError },
        ).drainLane(lane)

        assertThat(outbox.row("send")?.lastError).isEqualTo(MediaLocationRefusal.REASON)
        assertThat(handed["send"]).isEqualTo(MediaLocationRefusal.REASON)
        assertThat(MediaLocationRefusal.isReason(outbox.row("plain")?.lastError)).isFalse()
        assertThat(handed["plain"]).startsWith("Prerequisite(s) failed")
    }

    @Test
    fun `a dependent of an upload whose bytes are lost carries that loss, so its bubble says it instead of retrying`() = runTest {
        enqueueOn("upload", OutboxLanes.MEDIA)
        outbox.markExhausted("upload", MediaLoss.REASON)
        enqueueOn("send", lane, dependsOn = setOf("upload"))
        val handed = mutableMapOf<String, String?>()

        OutboxDrainer(
            outbox,
            mapOf(OutboxKind.SEND_MESSAGE to MutationSender { SendResult.Success }),
            onExhausted = { handed[it.cmid] = it.lastError },
        ).drainLane(lane)

        assertThat(outbox.row("send")?.lastError).isEqualTo(MediaLoss.REASON)
        assertThat(handed["send"]).isEqualTo(MediaLoss.REASON)
    }

    @Test
    fun `a dependent of a Kernel piece cut on its way carries that reason, and never hides a lost media`() = runTest {
        enqueueOn("kernel", OutboxLanes.MEDIA)
        outbox.markExhausted("kernel", MediaOnlineOnly.REASON)
        enqueueOn("lost", OutboxLanes.MEDIA)
        outbox.markExhausted("lost", MediaLoss.REASON)
        enqueueOn("send", lane, dependsOn = setOf("kernel"))
        enqueueOn("both", lane, dependsOn = setOf("kernel", "lost"))

        drainer { SendResult.Success }.drainLane(lane)

        assertThat(outbox.row("send")?.lastError).isEqualTo(MediaOnlineOnly.REASON)
        assertThat(outbox.row("both")?.lastError).isEqualTo(MediaLoss.REASON)
    }

    @Test
    fun `a dependent of a Kernel piece the server never took speaks of the server too (#26580)`() = runTest {
        enqueueOn("kernel", OutboxLanes.MEDIA)
        outbox.markExhausted("kernel", MediaServerUnavailable.REASON)
        enqueueOn("send", lane, dependsOn = setOf("kernel"))

        drainer { SendResult.Success }.drainLane(lane)

        assertThat(outbox.row("send")?.lastError).isEqualTo(MediaServerUnavailable.REASON)
    }

    @Test
    fun `a dependent of a refused piece says the same refusal, before anything a new try could repair (#26580)`() = runTest {
        enqueueOn("heavy", OutboxLanes.MEDIA)
        outbox.markExhausted("heavy", MediaRefusal.TOO_LARGE)
        enqueueOn("cut", OutboxLanes.MEDIA)
        outbox.markExhausted("cut", MediaOnlineOnly.REASON)
        enqueueOn("send", lane, dependsOn = setOf("cut", "heavy"))

        drainer { SendResult.Success }.drainLane(lane)

        assertThat(outbox.row("send")?.lastError).isEqualTo(MediaRefusal.TOO_LARGE)
    }

    @Test
    fun `drainLane delivers a dependent whose prerequisite never existed`() = runTest {
        val story = OutboxLanes.STORY
        enqueueOn("publish", story, dependsOn = setOf("never-enqueued"))

        val report = drainer { SendResult.Success }.drainLane(story)

        assertThat(report.delivered).isEqualTo(1)
        assertThat(outbox.stateOf("publish")).isNull()
    }

    private suspend fun enqueuePublish(
        cmid: String,
        rowLane: String,
        dependsOn: Set<String>,
        mediaIds: List<String>,
    ) {
        outbox.enqueue(
            OutboxMutation(
                OutboxKind.PUBLISH_STORY,
                rowLane,
                targetId = cmid,
                payload = MeeshyApi.json.encodeToString(CreateStoryRequest(content = "hi", mediaIds = mediaIds)),
                dependsOn = dependsOn,
                cmid = cmid,
            ),
        )
    }

    private suspend fun mediaIdsOfPublish(cmid: String): List<String>? =
        outbox.deliverable(OutboxLanes.STORY).single { it.cmid == cmid }
            .let { MeeshyApi.json.decodeFromString<CreateStoryRequest>(it.payload).mediaIds }

    private fun graftingDrainer(sender: MutationSender) =
        OutboxDrainer(
            outbox,
            mapOf(OutboxKind.SEND_MESSAGE to sender, OutboxKind.PUBLISH_STORY to sender),
            graftProducedId = { dependent, placeholder, realId ->
                PublishMediaWriteBack.graft(dependent.payload, placeholder, realId)
            },
        )

    @Test
    fun `drainLane grafts a produced id into a waiting dependent publish`() = runTest {
        enqueueOn("upload", OutboxLanes.MEDIA)
        enqueuePublish("publish", OutboxLanes.STORY, dependsOn = setOf("upload"), mediaIds = listOf("upload"))

        val report = graftingDrainer { row ->
            if (row.cmid == "upload") SendResult.SuccessWithId("real-77") else SendResult.Success
        }.drainLane(OutboxLanes.MEDIA)

        assertThat(report.delivered).isEqualTo(1)
        assertThat(outbox.stateOf("upload")).isNull()
        assertThat(mediaIdsOfPublish("publish")).containsExactly("real-77")
    }

    @Test
    fun `SuccessWithId counts as a delivery and removes the row`() = runTest {
        enqueueOn("upload", OutboxLanes.MEDIA)

        val report = graftingDrainer { SendResult.SuccessWithId("real-77") }.drainLane(OutboxLanes.MEDIA)

        assertThat(report.delivered).isEqualTo(1)
        assertThat(outbox.observeAll().first()).isEmpty()
    }

    @Test
    fun `a plain Success leaves a dependent placeholder untouched`() = runTest {
        enqueueOn("upload", OutboxLanes.MEDIA)
        enqueuePublish("publish", OutboxLanes.STORY, dependsOn = setOf("upload"), mediaIds = listOf("upload"))

        graftingDrainer { SendResult.Success }.drainLane(OutboxLanes.MEDIA)

        assertThat(mediaIdsOfPublish("publish")).containsExactly("upload")
    }

    @Test
    fun `drainLane holds a multi-dependency publish until every prerequisite lands`() = runTest {
        enqueueOn("u1", OutboxLanes.MEDIA)
        enqueueOn("u2", OutboxLanes.MEDIA)
        outbox.markSucceeded("u1")
        enqueueOn("publish", OutboxLanes.STORY, dependsOn = setOf("u1", "u2"))

        val report = drainer { SendResult.Success }.drainLane(OutboxLanes.STORY)

        assertThat(report.stoppedOnBlockedDependency).isTrue()
        assertThat(report.delivered).isEqualTo(0)
        assertThat(outbox.stateOf("publish")).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `drainLane delivers a multi-dependency publish once every prerequisite has succeeded`() = runTest {
        enqueueOn("u1", OutboxLanes.MEDIA)
        enqueueOn("u2", OutboxLanes.MEDIA)
        outbox.markSucceeded("u1")
        outbox.markSucceeded("u2")
        enqueueOn("publish", OutboxLanes.STORY, dependsOn = setOf("u1", "u2"))

        val report = drainer { SendResult.Success }.drainLane(OutboxLanes.STORY)

        assertThat(report.delivered).isEqualTo(1)
        assertThat(outbox.stateOf("publish")).isNull()
    }

    @Test
    fun `drainLane cascade-exhausts a multi-dependency publish when any prerequisite exhausted`() = runTest {
        enqueueOn("u1", OutboxLanes.MEDIA)
        enqueueOn("u2", OutboxLanes.MEDIA)
        outbox.markExhausted("u1", "upload failed")
        enqueueOn("publish", OutboxLanes.STORY, dependsOn = setOf("u1", "u2"))
        val exhaustedCmids = mutableListOf<String>()

        val report = OutboxDrainer(
            outbox,
            mapOf(OutboxKind.SEND_MESSAGE to MutationSender { SendResult.Success }),
            onExhausted = { exhaustedCmids += it.cmid },
        ).drainLane(OutboxLanes.STORY)

        assertThat(report.exhausted).isEqualTo(1)
        assertThat(report.delivered).isEqualTo(0)
        assertThat(exhaustedCmids).containsExactly("publish")
        assertThat(outbox.stateOf("publish")).isEqualTo(OutboxState.EXHAUSTED)
    }

    @Test
    fun `drainLane grafts each producer id into a publish waiting on several uploads`() = runTest {
        enqueueOn("u1", OutboxLanes.MEDIA)
        enqueueOn("u2", OutboxLanes.MEDIA)
        enqueuePublish(
            "publish",
            OutboxLanes.STORY,
            dependsOn = setOf("u1", "u2"),
            mediaIds = listOf("u1", "u2"),
        )

        graftingDrainer { row ->
            when (row.cmid) {
                "u1" -> SendResult.SuccessWithId("real-1")
                "u2" -> SendResult.SuccessWithId("real-2")
                else -> SendResult.Success
            }
        }.drainLane(OutboxLanes.MEDIA)

        assertThat(mediaIdsOfPublish("publish")).containsExactly("real-1", "real-2").inOrder()
    }

    @Test
    fun `drainLane fires onExhausted when transient retries run out`() = runTest {
        enqueueSend("m1")
        repeat(OutboxRepository.MAX_ATTEMPTS - 1) { outbox.markFailed("m1") }
        val exhaustedCmids = mutableListOf<String>()

        OutboxDrainer(
            outbox,
            mapOf(OutboxKind.SEND_MESSAGE to MutationSender { SendResult.TransientFailure }),
            onExhausted = { exhaustedCmids += it.cmid },
        ).drainLane(lane)

        assertThat(exhaustedCmids).containsExactly("m1")
        assertThat(outbox.observeAll().first().single().stateEnum).isEqualTo(OutboxState.EXHAUSTED)
    }

    // --- Post like/bookmark FIFO replay on the shared SOCIAL lane (issue #4800) ---

    private suspend fun enqueueLike(cmid: String, postId: String, kind: OutboxKind) {
        outbox.enqueue(
            OutboxMutation(kind, OutboxLanes.SOCIAL, targetId = postId, payload = "", cmid = cmid),
        )
    }

    private fun socialDrainer(sender: MutationSender) = OutboxDrainer(
        outbox,
        mapOf(
            OutboxKind.LIKE_POST to sender,
            OutboxKind.UNLIKE_POST to sender,
            OutboxKind.BOOKMARK_POST to sender,
            OutboxKind.UNBOOKMARK_POST to sender,
        ),
    )

    @Test
    fun `drainLane replays a like queued while offline once the sender succeeds`() = runTest {
        enqueueLike("l1", "post1", OutboxKind.LIKE_POST)

        val report = socialDrainer { SendResult.Success }.drainLane(OutboxLanes.SOCIAL)

        assertThat(report.delivered).isEqualTo(1)
        assertThat(outbox.observeAll().first()).isEmpty()
    }

    @Test
    fun `drainLane replays a like-then-bookmark burst of the same post in FIFO order`() = runTest {
        enqueueLike("l1", "post1", OutboxKind.LIKE_POST)
        enqueueLike("bm1", "post1", OutboxKind.BOOKMARK_POST)
        val deliveredOrder = mutableListOf<String>()

        val report = socialDrainer { row -> deliveredOrder += row.cmid; SendResult.Success }
            .drainLane(OutboxLanes.SOCIAL)

        assertThat(report.delivered).isEqualTo(2)
        assertThat(deliveredOrder).containsExactly("l1", "bm1").inOrder()
    }

    @Test
    fun `drainLane stops the social lane on a transient failure so a later unlike never races ahead`() = runTest {
        enqueueLike("l1", "post1", OutboxKind.LIKE_POST)
        enqueueLike("ul2", "post2", OutboxKind.UNLIKE_POST)
        var calls = 0

        val report = socialDrainer { calls++; SendResult.TransientFailure }.drainLane(OutboxLanes.SOCIAL)

        assertThat(report.stoppedOnTransientFailure).isTrue()
        assertThat(calls).isEqualTo(1)
        assertThat(outbox.observeAll().first().map { it.cmid }).containsExactly("l1", "ul2")
    }

    @Test
    fun `drainLane exhausts a permanently-rejected like and reports it through onExhausted`() = runTest {
        enqueueLike("l1", "post1", OutboxKind.LIKE_POST)
        val exhausted = mutableListOf<OutboxEntity>()

        val report = OutboxDrainer(
            outbox,
            mapOf(OutboxKind.LIKE_POST to MutationSender { SendResult.PermanentFailure("post gone") }),
            onExhausted = { exhausted += it },
        ).drainLane(OutboxLanes.SOCIAL)

        assertThat(report.exhausted).isEqualTo(1)
        assertThat(exhausted.single().cmid).isEqualTo("l1")
        assertThat(exhausted.single().kindEnum).isEqualTo(OutboxKind.LIKE_POST)
        assertThat(exhausted.single().targetId).isEqualTo("post1")
        assertThat(outbox.observeAll().first().single().stateEnum).isEqualTo(OutboxState.EXHAUSTED)
    }

    @Test
    fun `an offline like-then-unlike of the same post never reaches the sender`() = runTest {
        // Coalescing (OutboxCoalescer) annihilates the pair before the drainer ever
        // sees a row — the definitive proof a rapid offline toggle burst costs one
        // delivery, not two, and never a stray call to the network.
        outbox.enqueue(OutboxMutation(OutboxKind.LIKE_POST, OutboxLanes.SOCIAL, targetId = "post1", payload = ""))
        outbox.enqueue(OutboxMutation(OutboxKind.UNLIKE_POST, OutboxLanes.SOCIAL, targetId = "post1", payload = ""))
        var calls = 0

        val report = socialDrainer { calls++; SendResult.Success }.drainLane(OutboxLanes.SOCIAL)

        assertThat(calls).isEqualTo(0)
        assertThat(report.delivered).isEqualTo(0)
        assertThat(outbox.observeAll().first()).isEmpty()
    }
}
