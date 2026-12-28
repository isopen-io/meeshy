package me.meeshy.sdk.identity

import android.content.Context
import com.google.common.truth.Truth.assertThat
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.store.inMemoryDatabase
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.identity.KnownPerson
import me.meeshy.sdk.net.api.PostApi
import org.junit.After
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class KnownPeopleStoreTest {

    private lateinit var db: MeeshyDatabase

    @Before fun setUp() { db = inMemoryDatabase() }

    @After fun tearDown() { db.close() }

    private val gold = ServedProfileDecorItem(pack = "rings", item = "gold", origin = PackOrigin.BUILTIN)

    private fun ada(version: String = "v1") =
        KnownPerson.of(id = "u1", name = "Ada", username = "ada", avatarUrl = "https://a/1.jpg", ring = gold, identityVersion = version)

    private fun TestScope.store() = KnownPeopleStore(KeyedJsonCache(db.keyedJsonCacheDao()), backgroundScope)

    @Test
    fun `une personne apprise se lit tout de suite, sans attente`() = runTest(StandardTestDispatcher()) {
        val store = store()

        store.remember(listOf(ada()))

        assertThat(store.person("u1")?.name).isEqualTo("Ada")
        assertThat(store.ring("u1", served = null)).isEqualTo(gold)
    }

    /** Sans personne, une page réduite coûterait une requête d'identités de plus : rien ne s'annonce. */
    @Test
    fun `les surfaces n'annoncent des auteurs reduits que si quelqu'un est connu et le drapeau allume`() = runTest(StandardTestDispatcher()) {
        var enabled = true
        val context = mockk<Context> {
            every { applicationContext } returns this
            every { getSharedPreferences(IdentityRefAnnouncement.PREFS, any()) } returns mockk {
                every { getBoolean(IdentityRefAnnouncement.KEY, any()) } answers { enabled }
            }
        }
        ReducedIdentitiesBench(ReducedIdentitiesGateway()).use { bench ->
            val store = store()
            val posts = bench.api.service(PostApi::class.java)
            val identities = KnownPeopleModule.provideSurfaceIdentities(context, store, IdentityRefResolver({ null }, store, backgroundScope))

            identities.posts { posts.getFeed(null, 30) }
            assertThat(store.knowsSomeone()).isTrue()
            identities.posts { posts.getFeed(null, 30) }
            enabled = false
            identities.posts { posts.getFeed(null, 30) }

            assertThat(bench.gateway.pages.map { it.surfaces }).containsExactly(emptyList<String>(), listOf("identity-ref-feed"), emptyList<String>()).inOrder()
        }
    }

    @Test
    fun `le contour servi par la surface prime sur celui que le client connait`() = runTest(StandardTestDispatcher()) {
        val store = store()
        store.remember(listOf(ada()))
        val served = ServedProfileDecorItem(pack = "rings", item = "blue")

        assertThat(store.ring("u1", served = served)).isEqualTo(served)
    }

    @Test
    fun `ce qui est appris survit au redemarrage, lu depuis la base chiffree`() = runTest(StandardTestDispatcher()) {
        store().apply { remember(listOf(ada())); flush() }

        val reborn = store()
        reborn.awaitRestored()

        assertThat(reborn.person("u1")).isEqualTo(ada())
    }

    @Test
    fun `le changement de compte vide la memoire et le disque`() = runTest(StandardTestDispatcher()) {
        val store = store()
        store.remember(listOf(ada()))
        store.flush()

        store.clear()
        val reborn = store()
        reborn.awaitRestored()

        assertThat(store.person("u1")).isNull()
        assertThat(reborn.person("u1")).isNull()
    }
}
