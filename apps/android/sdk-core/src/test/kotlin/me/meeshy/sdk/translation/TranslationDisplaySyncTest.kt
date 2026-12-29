package me.meeshy.sdk.translation

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.test.runTest
import me.meeshy.core.database.dao.ConversationDao
import me.meeshy.sdk.model.ApplicationPreferences
import me.meeshy.sdk.model.PreferenceCategoryCodecs
import me.meeshy.sdk.net.api.TranslationDisplayApi
import me.meeshy.sdk.net.api.TranslationDisplayDocument
import me.meeshy.sdk.preferences.CategorySyncRepository
import me.meeshy.sdk.notModifiedResponse
import me.meeshy.sdk.preferences.InMemoryPreferenceSnapshotStore
import me.meeshy.sdk.servedResponse
import me.meeshy.sdk.translation.TranslationDisplaySettings.ServedRule
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.io.IOException

@OptIn(ExperimentalCoroutinesApi::class)
class TranslationDisplaySyncTest {

    private val store = InMemoryPreferenceSnapshotStore()
    private val payloads = MutableStateFlow<List<String>>(emptyList())
    private val dao = mockk<ConversationDao> { every { observePayloadsContaining(any()) } returns payloads }
    private val api = mockk<TranslationDisplayApi>()
    private val state get() = TranslationDisplaySettings.state.value

    @Before
    fun setUp() = TranslationDisplaySettings.reset()

    @After
    fun tearDown() = TranslationDisplaySettings.reset()

    private fun TestScope.sync(signedIn: Boolean = true) = TranslationDisplaySync(
        scope = TestScope(UnconfinedTestDispatcher(testScheduler)),
        store = store,
        conversations = dao,
        api = api,
        hasSession = { signedIn },
        nowMillis = { 0L },
    )

    private suspend fun storeAccount(display: String?) = store.save(
        ACCOUNT_KEY,
        PreferenceCategoryCodecs.application.storageValue(ApplicationPreferences(translationDisplay = display)),
        0L,
    )

    @Test
    fun `the stored account choice is known at launch and follows the next one`() = runTest {
        storeAccount("translated")
        sync().onAppCreate()
        assertThat(state.account).isEqualTo("translated")

        storeAccount("original")
        assertThat(state.account).isEqualTo("original")
    }

    @Test
    fun `each conversation brings its own choice and one that lost it is forgotten`() = runTest {
        sync().onAppCreate()

        payloads.value = listOf(
            """{"id":"c1","type":"direct","userPreferences":[{"translationDisplay":"translated"}]}""",
            """{"id":"c2","type":"direct","preferences":{"translationDisplay":"original"},"userPreferences":[{"translationDisplay":"translated"}]}""",
            "illisible",
        )
        assertThat(state.conversations).containsExactly("c1", "translated", "c2", "original")

        payloads.value = emptyList()
        assertThat(state.conversations).isEmpty()
    }

    @Test
    fun `the pairs opened by the server apply on return to the foreground and survive a failed read`() = runTest {
        val rule = ServedRule("es", "fr", "message", "meeshy")
        coEvery { api.document(any()) } returns servedResponse(TranslationDisplayDocument(listOf(rule)))
        val sync = sync().also { it.onAppCreate() }

        sync.onForeground()
        assertThat(state.rules).containsExactly(rule)

        coEvery { api.document(any()) } throws IOException("offline")
        sync.onForeground()
        assertThat(state.rules).containsExactly(rule)

        coEvery { api.document(any()) } returns servedResponse(TranslationDisplayDocument())
        sync.onForeground()
        assertThat(state.rules).isEmpty()
    }

    @Test
    fun `each return asks again under the kept validator and an unchanged answer keeps the rules`() = runTest {
        val rule = ServedRule("es", "fr", "message", "meeshy")
        coEvery { api.document(null) } returns servedResponse(TranslationDisplayDocument(listOf(rule)), etag = "\"r1\"")
        coEvery { api.document("\"r1\"") } returns notModifiedResponse()
        val sync = sync().also { it.onAppCreate() }

        repeat(3) { sync.onForeground() }

        assertThat(state.rules).containsExactly(rule)
        coVerify(exactly = 1) { api.document(null) }
        coVerify(exactly = 2) { api.document("\"r1\"") }
    }

    @Test
    fun `an account change forgets the rules and their validator together`() = runTest {
        coEvery { api.document(any()) } returns servedResponse(TranslationDisplayDocument(), etag = "\"r1\"")
        val sync = sync()
        sync.onForeground()
        store.clearAll()

        sync.onForeground()

        coVerify(exactly = 2) { api.document(null) }
    }

    @Test
    fun `a return that came before the account was known reads the rules once it is, and only then (#26647)`() = runTest {
        coEvery { api.document(any()) } returns servedResponse(TranslationDisplayDocument())
        val accounts = MutableStateFlow<String?>(null)
        val sync = TranslationDisplaySync(
            TestScope(UnconfinedTestDispatcher(testScheduler)), store, dao, api, { accounts.value != null }, { 0L }, accounts,
        ).also { it.onAppCreate() }

        sync.onForeground()
        coVerify(exactly = 0) { api.document(any()) }

        accounts.value = "u1"
        coVerify(exactly = 1) { api.document(any()) }

        accounts.value = null
        accounts.value = "u1"
        coVerify(exactly = 1) { api.document(any()) }

        accounts.value = null
        sync.clear()
        accounts.value = "u2"
        coVerify(exactly = 2) { api.document(any()) }
    }

    @Test
    fun `rules read with the preferences cost no request of their own, and their route takes over when they were not`() = runTest {
        coEvery { api.document(any()) } returns servedResponse(TranslationDisplayDocument())
        var joined = true
        val sync = TranslationDisplaySync(
            TestScope(UnconfinedTestDispatcher(testScheduler)), store, dao, api, { true }, { 0L }, readWithPreferences = { joined },
        )

        sync.onForeground()
        coVerify(exactly = 0) { api.document(any()) }

        joined = false
        sync.onForeground()
        coVerify(exactly = 1) { api.document(any()) }
    }

    @Test
    fun `nobody signed in asks nothing to the server`() = runTest {
        sync(signedIn = false).onForeground()

        coVerify(exactly = 0) { api.document(any()) }
    }

    @Test
    fun `the account choice is applied at once kept on the device and sent alone`() = runTest {
        store.save(ACCOUNT_KEY, """{"accentColor":"green","translationDisplay":"original"}""", 0L)
        val categories = mockk<CategorySyncRepository> { coEvery { enqueueTranslationDisplay("translated", "fr") } returns true }

        val queued = TranslationDisplayPreference(store, categories, mockk { every { nowMillis() } returns 1L }).setAutomatic(true, "fr")

        val stored = PreferenceCategoryCodecs.application.fromStorage(store.observe(ACCOUNT_KEY).first())
        assertThat(queued).isTrue()
        assertThat(state.account).isEqualTo("translated")
        assertThat(stored.translationDisplay).isEqualTo("translated")
        assertThat(stored.translationLanguage).isEqualTo("fr")
        assertThat(stored.accentColor).isEqualTo("green")
    }

    private companion object {
        const val ACCOUNT_KEY = "block:application"
    }
}
