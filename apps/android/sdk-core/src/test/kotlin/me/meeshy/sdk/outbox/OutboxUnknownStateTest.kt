package me.meeshy.sdk.outbox

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.core.database.entity.OutboxEntity
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * #25089 — la colonne `state` porte le nom d'un cas d'[OutboxState], donc elle devient illisible dès qu'un
 * build PLUS RÉCENT y grave un cas que celui-ci ne connaît pas.
 *
 * `OutboxDrainer.drainLane` filtre `deliverable(lane)` sur `stateEnum` AVANT sa boucle : une seule ligne
 * indécodable ne coûtait pas son envoi mais toute sa LANE — et une lane de messages porte les envois d'une
 * conversation, en FIFO strict.
 */
@RunWith(RobolectricTestRunner::class)
class OutboxUnknownStateTest {

    private lateinit var db: MeeshyDatabase
    private lateinit var outbox: OutboxRepository
    private val lane = OutboxLanes.REACTION

    @Before
    fun setUp() {
        db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
            .allowMainThreadQueries().build()
        outbox = OutboxRepository(db, db.outboxDao())
    }

    @After
    fun tearDown() = db.close()

    private fun row(cmid: String, state: String) = OutboxEntity(
        cmid = cmid,
        lane = lane,
        kind = OutboxKind.ADD_REACTION.name,
        targetId = "m1:$cmid",
        payload = "{}",
        dependsOn = null,
        attempts = 0,
        state = state,
        createdAt = 1L,
        updatedAt = 1L,
    )

    @Test
    fun `un etat que ce build ne connait pas se lit comme epuise`() = runTest {
        db.outboxDao().upsert(row("r1", "QUARANTINED"))

        assertThat(db.outboxDao().find("r1")!!.stateEnum).isEqualTo(OutboxState.EXHAUSTED)
    }

    @Test
    fun `le repli ne reecrit pas la colonne - la valeur reste sur le disque`() = runTest {
        db.outboxDao().upsert(row("r1", "QUARANTINED"))

        db.outboxDao().find("r1")!!.stateEnum

        assertThat(db.outboxDao().find("r1")!!.state).isEqualTo("QUARANTINED")
        assertThat(OutboxState.fromDiskValue("QUARANTINED")).isNull()
        assertThat(OutboxState.fromDiskValue("PENDING")).isEqualTo(OutboxState.PENDING)
    }

    @Test
    fun `une ligne dont l'etat est inconnu n'arrete plus sa lane`() = runTest {
        db.outboxDao().upsert(row("r1", "QUARANTINED"))
        db.outboxDao().upsert(row("r2", OutboxState.PENDING.name))
        val sent = mutableListOf<String>()
        val drainer = OutboxDrainer(
            outbox,
            mapOf(
                OutboxKind.ADD_REACTION to MutationSender { row ->
                    sent += row.cmid
                    SendResult.Success
                },
            ),
        )

        val report = drainer.drainLane(lane)

        assertThat(sent).containsExactly("r2")
        assertThat(report.delivered).isEqualTo(1)
    }
}
