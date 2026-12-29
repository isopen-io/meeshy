package me.meeshy.sdk.preferences

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.every
import io.mockk.mockk
import java.io.IOException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.AudioPreferenceSyncBody
import me.meeshy.sdk.model.NotificationPreferenceSyncBody
import me.meeshy.sdk.model.PreferenceCategory
import me.meeshy.sdk.model.PreferenceCategoryCodecs
import me.meeshy.sdk.model.PrivacyPreferenceSyncBody
import me.meeshy.sdk.model.PrivacyPreferences
import me.meeshy.sdk.model.UserNotificationPreferences
import me.meeshy.sdk.model.VideoQuality
import me.meeshy.sdk.net.MeeshyApi
import me.meeshy.sdk.net.runsWithoutReplay
import me.meeshy.sdk.net.api.PreferencesApi
import me.meeshy.sdk.net.api.TranslationDisplayDocument
import me.meeshy.sdk.notModifiedResponse
import me.meeshy.sdk.refusedResponse
import me.meeshy.sdk.servedResponse
import me.meeshy.sdk.socket.PreferencesSocketManager
import me.meeshy.sdk.socket.SocketConnectionState
import org.junit.Test

/** Les sept catégories en une lecture conditionnelle (#26646) : combien de requêtes, et ce qui reste protégé. */
class PreferencesCatchUpTest {

    private class Rig(test: TestScope) {
        val harness = UserPreferencesHarness(test)
        val readApi get() = harness.readApi
        val api: PreferencesApi = mockk {
            coEvery { getNotification() } returns ApiResponse(success = false)
            coEvery { getPrivacy() } returns ApiResponse(success = false)
            coEvery { getAudio() } returns ApiResponse(success = false)
        }
        val coordinator = PreferencesSyncCoordinator(
            socketManager = mockk<PreferencesSocketManager> { every { categoryPreferencesUpdated } returns MutableSharedFlow() },
            connectionManager = harness.socket,
            preferencesApi = api,
            outboxRepository = harness.outbox,
            notificationStore = harness.notificationStore,
            privacyStore = harness.privacyStore,
            audioStore = harness.audioStore,
            scope = test.backgroundScope,
            categorySync = harness.sync,
        )

        suspend fun videoQuality(): VideoQuality = PreferenceCategoryCodecs.video
            .fromStorage(harness.snapshotStore.observe("block:video").first()).videoQuality
    }

    private fun blocks(quality: String = "high", online: Boolean = false, push: Boolean = false): JsonObject = JsonObject(
        mapOf(
            "notification" to MeeshyApi.json.encodeToJsonElement(
                NotificationPreferenceSyncBody.serializer(),
                NotificationPreferenceSyncBody.from(UserNotificationPreferences(pushEnabled = push)),
            ),
            "privacy" to MeeshyApi.json.encodeToJsonElement(
                PrivacyPreferenceSyncBody.serializer(),
                PrivacyPreferenceSyncBody.from(PrivacyPreferences(showOnlineStatus = online)),
            ),
            "audio" to MeeshyApi.json.encodeToJsonElement(AudioPreferenceSyncBody.serializer(), AudioPreferenceSyncBody(false)),
            "video" to MeeshyApi.json.parseToJsonElement("""{"videoQuality":"$quality"}""").jsonObject,
            "message" to JsonObject(emptyMap()),
            "document" to JsonObject(emptyMap()),
            "application" to JsonObject(emptyMap()),
        ),
    )

    @Test
    fun `une lecture pose les sept categories, aucune route par categorie ne part`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(null) } returns servedResponse(blocks(), etag = "\"v1\"")

        rig.coordinator.hydrateCachedCategories()

        assertThat(rig.harness.notificationStore.preferences.value.pushEnabled).isFalse()
        assertThat(rig.harness.privacyStore.preferences.value.showOnlineStatus).isFalse()
        assertThat(rig.harness.audioStore.preferences.value.autoTranscribeIncoming).isFalse()
        assertThat(rig.videoQuality()).isEqualTo(VideoQuality.HIGH)
        coVerify(exactly = 1) { rig.readApi.getBlocks(any()) }
        coVerify(exactly = 0) { rig.readApi.getBlock(any()) }
        coVerify(exactly = 0) { rig.api.getNotification() }
    }

    @Test
    fun `le compte, le premier plan et la socket partagent la lecture du lancement`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(any()) } returns servedResponse(blocks(), etag = "\"v1\"")

        listOf(
            async { rig.coordinator.hydrateOnEachAccount(flowOf("u1")) },
            async { rig.coordinator.hydrateCachedCategories() },
            async { rig.coordinator.hydrateCachedCategories() },
        ).awaitAll()

        coVerify(exactly = 1) { rig.readApi.getBlocks(any()) }
    }

    @Test
    fun `une reconnexion rejoue le validateur, et un 304 ne touche a rien`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(null) } returns servedResponse(blocks(), etag = "\"v1\"")
        coEvery { rig.readApi.getBlocks("\"v1\"") } returns notModifiedResponse()
        rig.coordinator.start()
        testScheduler.runCurrent()

        listOf(
            SocketConnectionState.CONNECTED,
            SocketConnectionState.DISCONNECTED,
            SocketConnectionState.CONNECTED,
        ).forEach {
            rig.harness.connection.value = it
            testScheduler.runCurrent()
        }

        coVerify(exactly = 1) { rig.readApi.getBlocks(null) }
        coVerify(exactly = 1) { rig.readApi.getBlocks("\"v1\"") }
        assertThat(rig.videoQuality()).isEqualTo(VideoQuality.HIGH)
    }

    @Test
    fun `un bloc change ici depuis la derniere lecture se relit en entier`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(any()) } returns servedResponse(blocks(), etag = "\"v1\"")
        rig.coordinator.hydrateCachedCategories()
        rig.harness.privacyStore.setPreferences(rig.harness.privacyStore.preferences.value.copy(showOnlineStatus = true))
        advanceTimeBy(60_000)

        rig.coordinator.hydrateCachedCategories()

        coVerify(exactly = 2) { rig.readApi.getBlocks(null) }
        assertThat(rig.harness.privacyStore.preferences.value.showOnlineStatus).isFalse()
    }

    private fun JsonObject.including(rules: String): JsonObject =
        JsonObject(this + ("included" to MeeshyApi.json.parseToJsonElement("""{"translation-display":{"defaultRules":[$rules]}}""")))

    private suspend fun Rig.rules() = harness.sync.translationRules().observe().first()

    @Test
    fun `les regles de traduction voyagent avec les preferences, et un 304 les confirme`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(null, "translation-display") } returns servedResponse(blocks().including(RULE), etag = "\"v1\"")
        coEvery { rig.readApi.getBlocks("\"v1\"", "translation-display") } returns notModifiedResponse()

        assertThat(rig.coordinator.readTranslationRules()).isTrue()
        assertThat(rig.rules().map { it.source to it.target }).containsExactly("es" to "fr")
        assertThat(rig.videoQuality()).isEqualTo(VideoQuality.HIGH)

        advanceTimeBy(60_000)
        assertThat(rig.coordinator.readTranslationRules()).isTrue()
        coVerify(exactly = 1) { rig.readApi.getBlocks("\"v1\"", any()) }
        coVerify(exactly = 2) { rig.readApi.getBlocks(any(), any()) }
    }

    @Test
    fun `une passerelle qui ne joint pas les regles ne repond jamais d'elles, son 304 compris`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(null, any()) } returns servedResponse(blocks(), etag = "\"v1\"")
        coEvery { rig.readApi.getBlocks("\"v1\"", any()) } returns notModifiedResponse()

        assertThat(rig.coordinator.readTranslationRules()).isFalse()
        advanceTimeBy(60_000)
        assertThat(rig.coordinator.readTranslationRules()).isFalse()
        assertThat(rig.videoQuality()).isEqualTo(VideoQuality.HIGH)
    }

    @Test
    fun `des regles posees depuis par leur propre route ne sont plus celles que le 304 confirme`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(null, any()) } returns servedResponse(blocks().including(RULE), etag = "\"v1\"")
        coEvery { rig.readApi.getBlocks("\"v1\"", any()) } returns notModifiedResponse()
        rig.coordinator.readTranslationRules()
        rig.harness.sync.translationRules().keepFromRoute(TranslationDisplayDocument(), etag = "\"r2\"")

        advanceTimeBy(60_000)
        assertThat(rig.coordinator.readTranslationRules()).isFalse()
    }

    @Test
    fun `la relecture ne se rejoue pas sur un refus`() = runTest {
        val rig = Rig(this)
        var replayable = 0
        coEvery { rig.readApi.getBlocks(any(), any()) } answers {
            if (!runsWithoutReplay) replayable++
            servedResponse(blocks(), etag = "\"v1\"")
        }

        rig.coordinator.hydrateCachedCategories()

        coVerify(exactly = 1) { rig.readApi.getBlocks(any(), any()) }
        assertThat(replayable).isEqualTo(0)
    }

    @Test
    fun `une ecriture en attente garde sa valeur, et la lecture suivante rend le corps entier`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(any()) } returns servedResponse(blocks(), etag = "\"v1\"")
        rig.harness.sync.markPending(PreferenceCategory.PRIVACY)

        rig.coordinator.hydrateCachedCategories()

        assertThat(rig.harness.privacyStore.preferences.value.showOnlineStatus).isTrue()
        assertThat(rig.harness.notificationStore.preferences.value.pushEnabled).isFalse()

        rig.harness.sync.clearPending(PreferenceCategory.PRIVACY)
        advanceTimeBy(60_000)
        rig.coordinator.hydrateCachedCategories()

        coVerify(exactly = 2) { rig.readApi.getBlocks(null) }
        assertThat(rig.harness.privacyStore.preferences.value.showOnlineStatus).isFalse()
    }

    @Test
    fun `un choix fait pendant l'aller-retour n'est pas recouvert par la reponse`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(any()) } coAnswers {
            rig.harness.privacyStore.setPreferences(PrivacyPreferences(showOnlineStatus = true, showLastSeen = false))
            servedResponse(blocks(online = false), etag = "\"v1\"")
        }

        rig.coordinator.hydrateCachedCategories()

        assertThat(rig.harness.privacyStore.preferences.value.showOnlineStatus).isTrue()
        assertThat(rig.videoQuality()).isEqualTo(VideoQuality.HIGH)
    }

    @Test
    fun `une passerelle sans lecture unique est retenue, les sept routes prennent le relais`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(any()) } returns refusedResponse(404)
        coEvery { rig.readApi.getBlock(any()) } returns ApiResponse(success = false)

        rig.coordinator.hydrateCachedCategories()
        rig.coordinator.hydrateCachedCategories()

        coVerify(exactly = 1) { rig.readApi.getBlocks(any()) }
        coVerify(exactly = 2) { rig.api.getNotification() }
        coVerify(exactly = 2) { rig.readApi.getBlock("video") }
    }

    @Test
    fun `une panne ne declenche aucune autre lecture et ne sert pas de reponse au suivant`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(any()) } throws IOException("offline")

        rig.coordinator.hydrateCachedCategories()
        rig.coordinator.hydrateCachedCategories()

        coVerify(exactly = 2) { rig.readApi.getBlocks(any()) }
        coVerify(exactly = 0) { rig.readApi.getBlock(any()) }
        coVerify(exactly = 0) { rig.api.getNotification() }
    }

    @Test
    fun `chaque compte qui s'ouvre relit ses preferences, une fois par ouverture`() = runTest {
        val rig = Rig(this)
        coEvery { rig.readApi.getBlocks(any()) } returns servedResponse(blocks(), etag = "\"v1\"")

        rig.coordinator.hydrateOnEachAccount(flowOf(null, "u1", "u1", null, "u1"))

        assertThat(rig.harness.audioStore.preferences.value.autoTranscribeIncoming).isFalse()
        coVerify(exactly = 2) { rig.readApi.getBlocks(any()) }
    }

    private companion object {
        const val RULE = """{"source":"es","target":"fr","kind":"message","engine":"meeshy"}"""
    }
}
