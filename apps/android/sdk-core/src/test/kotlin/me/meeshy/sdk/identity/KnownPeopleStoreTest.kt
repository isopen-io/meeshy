package me.meeshy.sdk.identity

import com.google.common.truth.Truth.assertThat
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.MeeshyDatabase
import me.meeshy.sdk.cache.KeyedJsonCache
import me.meeshy.sdk.cache.store.inMemoryDatabase
import me.meeshy.sdk.model.PackOrigin
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.identity.KnownPerson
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
