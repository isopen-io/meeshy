package me.meeshy.sdk.user

import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.CacheClock
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.MeeshyUser
import me.meeshy.sdk.model.PublicProfile
import me.meeshy.sdk.model.UserUpdatedEvent
import me.meeshy.sdk.net.api.UserApi
import me.meeshy.sdk.outbox.OutboxRepository
import me.meeshy.sdk.profile.ProfileCacheRepository
import me.meeshy.sdk.session.SessionRepository
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import retrofit2.HttpException
import retrofit2.Response

/** #26655 — le nom et les images d'un auteur : le cache d'abord, sinon ces champs seuls. */
@RunWith(RobolectricTestRunner::class)
class PublicIdentityReaderTest {
    private val db = Room.inMemoryDatabaseBuilder(
        ApplicationProvider.getApplicationContext(),
        MeeshyDatabase::class.java,
    ).allowMainThreadQueries().build()

    private var now = 1_000L
    private val clock = object : CacheClock { override fun nowMillis(): Long = now }
    private val profiles = ProfileCacheRepository(KeyedJsonCache(db.keyedJsonCacheDao(), clock))
    private val api = mockk<UserApi>()
    private val users = UserRepository(
        userApi = api,
        sessionRepository = mockk<SessionRepository>(relaxed = true),
        outboxRepository = mockk<OutboxRepository>(relaxed = true),
    )
    private val reader = PublicIdentityReader(profiles, users) { now }

    private val id = "64b7f0a1c2d3e4f5a6b7c8d9"

    @After
    fun tearDown() = db.close()

    private fun serve(user: MeeshyUser) {
        coEvery { api.getPublicProfile(id, any(), any()) } returns ApiResponse(success = true, data = PublicProfile(user = user))
    }

    private fun verifyReads(times: Int) = coVerify(exactly = times) { api.getPublicProfile(any(), any(), any()) }

    @Test
    fun `un auteur inconnu se lit une fois, sans statistiques ni presence`() = runTest {
        serve(MeeshyUser(id = id, username = "lea", banner = "https://b"))

        assertThat(reader.identity(id)?.banner).isEqualTo("https://b")
        assertThat(reader.identity(id)?.banner).isEqualTo("https://b")

        verifyReads(1)
        coVerify(exactly = 1) { api.getPublicProfile(id, null, PublicIdentity.FIELDS) }
    }

    @Test
    fun `une fiche gardee dispense de toute lecture`() = runTest {
        profiles.store(MeeshyUser(id = id, username = "lea", bio = "ma bio"), id, ticket = null)

        assertThat(reader.identity(id)?.username).isEqualTo("lea")

        verifyReads(0)
    }

    @Test
    fun `l identite seule ne se fait jamais passer pour une fiche`() = runTest {
        serve(MeeshyUser(id = id, username = "lea"))

        reader.identity(id)

        assertThat(profiles.cachedProfile(id)).isNull()
        assertThat(profiles.cachedProfile("lea")).isNull()
    }

    @Test
    fun `une fiche gardee reprend le nouveau nom et garde sa bio`() = runTest {
        profiles.store(MeeshyUser(id = id, username = "lea", displayName = "Lea", bio = "ma bio"), id, ticket = null)
        serve(MeeshyUser(id = id, username = "lea", displayName = "Lea Martin", banner = "https://b"))

        reader.served(id)

        val card = profiles.cachedProfile(id)
        assertThat(card?.displayName).isEqualTo("Lea Martin")
        assertThat(card?.banner).isEqualTo("https://b")
        assertThat(card?.bio).isEqualTo("ma bio")
    }

    @Test
    fun `une identite d un jour se relit, et sert encore hors ligne`() = runTest {
        serve(MeeshyUser(id = id, username = "lea", displayName = "Lea"))
        reader.identity(id)
        now += 24 * 60 * 60 * 1_000L
        coEvery { api.getPublicProfile(id, any(), any()) } throws IOException("offline")

        assertThat(reader.identity(id)?.displayName).isEqualTo("Lea")

        verifyReads(2)
    }

    @Test
    fun `un compte que la passerelle ne sert plus ne se reaffiche pas depuis le cache`() = runTest {
        profiles.store(MeeshyUser(id = id, username = "lea", displayName = "Lea"), id, ticket = null)
        now += 24 * 60 * 60 * 1_000L
        coEvery { api.getPublicProfile(id, any(), any()) } throws HttpException(Response.error<Any>(404, "{}".toResponseBody()))

        assertThat(reader.identity(id)).isNull()

        assertThat(reader.kept(id)).isNull()
        assertThat(profiles.cachedProfile("lea")).isNull()
    }

    @Test
    fun `une passerelle en panne n efface pas l identite gardee`() = runTest {
        serve(MeeshyUser(id = id, username = "lea", displayName = "Lea"))
        reader.identity(id)
        now += 24 * 60 * 60 * 1_000L
        coEvery { api.getPublicProfile(id, any(), any()) } throws HttpException(Response.error<Any>(503, "{}".toResponseBody()))

        assertThat(reader.identity(id)?.displayName).isEqualTo("Lea")
    }

    @Test
    fun `un changement recu en direct repeint l identite gardee`() = runTest {
        serve(MeeshyUser(id = id, username = "lea", displayName = "Lea"))
        reader.identity(id)

        profiles.repaint(UserUpdatedEvent(userId = id, displayName = "Lea M.", username = "lea", hasNameGroup = true))

        assertThat(reader.identity(id)?.displayName).isEqualTo("Lea M.")
        verifyReads(1)
    }
}
