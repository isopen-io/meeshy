package me.meeshy.sdk.story

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.identity.ReducedIdentitiesBench
import me.meeshy.sdk.identity.ReducedIdentitiesGateway
import me.meeshy.sdk.net.api.StoryApi
import me.meeshy.sdk.outbox.OutboxRepository
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** #26651 — la barre et « Mes stories » lisent des auteurs réduits, et Room les garde complets. */
@RunWith(RobolectricTestRunner::class)
class StoryIdentityRefReadsTest {

    private val db = Room.inMemoryDatabaseBuilder(ApplicationProvider.getApplicationContext(), MeeshyDatabase::class.java)
        .allowMainThreadQueries()
        .build()
    private val bench = ReducedIdentitiesBench(ReducedIdentitiesGateway())
    private val stories = StoryRepository(
        bench.api.service(StoryApi::class.java), db, db.storyDao(), db.syncMetaDao(), OutboxRepository(db, db.outboxDao()),
        identities = bench.identities,
    )

    @After
    fun tearDown() {
        bench.close()
        db.close()
    }

    @Test
    fun `la barre s'ecrit avec le nom et la photo de ses auteurs`() = runTest {
        stories.refresh()

        val author = stories.cachedStories().single().author
        assertThat(author?.displayName).isEqualTo("Awa")
        assertThat(author?.avatar).isEqualTo("https://cdn.example/awa.jpg")
        assertThat(author?.avatarRing?.item).isEqualTo("aurora")
        assertThat(bench.gateway.pages.map { it.surfaces }).containsExactly(listOf("identity-ref-feed"))
    }

    @Test
    fun `une page, une difference et mes stories annoncent le fil, leurs commentaires les commentaires`() = runTest {
        stories.list()
        stories.listDelta("2026-12-27T09:00:00.000Z")
        stories.listMine()
        stories.comments("000000000000000000000a01")

        assertThat(bench.gateway.pages.map { it.surfaces })
            .containsExactly(listOf("identity-ref-feed"), listOf("identity-ref-feed"), listOf("identity-ref-feed"), listOf("identity-ref-comments"))
            .inOrder()
    }
}
