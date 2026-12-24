package me.meeshy.sdk.voice

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.mockk
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.audio.AudioPreferencesSyncRepository
import me.meeshy.sdk.audio.InMemoryAudioPreferencesStore
import me.meeshy.sdk.model.ApiResponse
import me.meeshy.sdk.model.AudioPreferences
import me.meeshy.sdk.model.voice.ConsentEntry
import me.meeshy.sdk.model.voice.ConsentPurpose
import me.meeshy.sdk.model.voice.ConsentsSnapshot
import me.meeshy.sdk.net.api.ConsentsApi
import org.junit.Test

class VoiceConsentGateTest {

    private class Fixture(
        val consentsApi: ConsentsApi,
        val store: InMemoryGrantedConsentsStore,
        val audio: InMemoryAudioPreferencesStore,
        val sync: AudioPreferencesSyncRepository,
        val gate: VoiceConsentGate,
    )

    private fun fixture(known: Set<ConsentPurpose> = emptySet(), local: AudioPreferences = AudioPreferences()): Fixture {
        val consentsApi = mockk<ConsentsApi>()
        val store = InMemoryGrantedConsentsStore(known)
        val audio = InMemoryAudioPreferencesStore(local)
        val sync = mockk<AudioPreferencesSyncRepository>(relaxed = true)
        val consents = ConsentsRepository(consentsApi, store)
        return Fixture(consentsApi, store, audio, sync, VoiceConsentGate(consents, store, audio, sync))
    }

    private fun entry(purpose: ConsentPurpose, granted: Boolean = true) =
        ApiResponse(success = true, data = ConsentEntry(purpose.wire, granted, "2026-10-01T10:00:00Z", "2026-08-30"))

    private fun snapshot(vararg entries: Pair<ConsentPurpose, Boolean>) =
        ApiResponse(success = true, data = ConsentsSnapshot(entries.map { (purpose, granted) -> ConsentEntry(purpose.wire, granted) }))

    @Test
    fun `voice processing the gateway confirmed is known without any request`() = runTest {
        val f = fixture(known = setOf(ConsentPurpose.VOICE_DATA))

        assertThat(f.gate.isKnownGranted).isTrue()
        assertThat(f.gate.fetchMissing()).isFalse()
        coVerify(exactly = 0) { f.consentsApi.consents() }
    }

    @Test
    fun `voice processing alone is enough, the voice profile is never required`() = runTest {
        val f = fixture().apply {
            coEvery { consentsApi.consents() } returns
                snapshot(ConsentPurpose.DATA_PROCESSING to true, ConsentPurpose.VOICE_DATA to true, ConsentPurpose.VOICE_PROFILE to false)
        }

        assertThat(f.gate.fetchMissing()).isFalse()
        assertThat(f.gate.isKnownGranted).isTrue()
    }

    @Test
    fun `without voice processing the consent is missing`() = runTest {
        val f = fixture().apply {
            coEvery { consentsApi.consents() } returns snapshot(ConsentPurpose.DATA_PROCESSING to true, ConsentPurpose.VOICE_DATA to false)
        }

        assertThat(f.gate.fetchMissing()).isTrue()
    }

    @Test
    fun `any error is fail-safe and never reports a missing consent`() = runTest {
        val offline = fixture().apply { coEvery { consentsApi.consents() } throws java.io.IOException("offline") }
        val refused = fixture().apply {
            coEvery { consentsApi.consents() } returns ApiResponse(success = false, error = "boom", code = "INTERNAL")
        }

        assertThat(offline.gate.fetchMissing()).isFalse()
        assertThat(refused.gate.fetchMissing()).isFalse()
    }

    @Test
    fun `granting asks for voice processing only, never the profile nor the cloning`() = runTest {
        val f = fixture()
        val before = f.audio.preferences.value
        coEvery { f.consentsApi.setConsent("voice-data", any()) } returns entry(ConsentPurpose.VOICE_DATA)

        f.gate.grant()

        coVerify(exactly = 1) { f.consentsApi.setConsent(any(), any()) }
        assertThat(f.store.granted.value).containsExactly(ConsentPurpose.VOICE_DATA, ConsentPurpose.DATA_PROCESSING)
        assertThat(f.gate.isKnownGranted).isTrue()
        val audio = f.audio.preferences.value
        assertThat(audio).isEqualTo(before.copy(transcriptionEnabled = true, audioTranslationEnabled = true))
        coVerify { f.sync.enqueueSync(audio) }
    }

    @Test
    fun `transcription that was off is written before the grant returns, so the retry finds it on`() = runTest {
        val f = fixture(local = AudioPreferences(transcriptionEnabled = false))
        coEvery { f.consentsApi.setConsent("voice-data", any()) } returns entry(ConsentPurpose.VOICE_DATA)

        f.gate.grant()

        coVerify(exactly = 1) { f.sync.pushNow(match { it.transcriptionEnabled }) }
    }

    @Test
    fun `transcription already on here is written too, another device may have cut it`() = runTest {
        val f = fixture(local = AudioPreferences(transcriptionEnabled = true))
        coEvery { f.consentsApi.setConsent("voice-data", any()) } returns entry(ConsentPurpose.VOICE_DATA)

        f.gate.grant()

        coVerify(exactly = 1) { f.sync.pushNow(match { it.transcriptionEnabled }) }
    }

    @Test
    fun `a refused grant throws before any local write`() = runTest {
        val f = fixture()
        val before = f.audio.preferences.value
        coEvery { f.consentsApi.setConsent("voice-data", any()) } returns entry(ConsentPurpose.VOICE_DATA, granted = false)

        val thrown = runCatching { f.gate.grant() }.exceptionOrNull()

        assertThat(thrown).isInstanceOf(VoiceConsentNotGrantedException::class.java)
        assertThat(f.store.granted.value).isEmpty()
        assertThat(f.audio.preferences.value).isEqualTo(before)
    }

    @Test
    fun `refreshing replaces the local set so a withdrawal made elsewhere is honoured`() = runTest {
        val f = fixture(known = setOf(ConsentPurpose.VOICE_PROFILE, ConsentPurpose.VOICE_DATA, ConsentPurpose.DATA_PROCESSING))
        coEvery { f.consentsApi.consents() } returns ApiResponse(
            success = true,
            data = ConsentsSnapshot(listOf(ConsentEntry("data-processing", true), ConsentEntry("voice-profile", false))),
        )

        ConsentsRepository(f.consentsApi, f.store).refresh()

        assertThat(f.store.granted.value).containsExactly(ConsentPurpose.DATA_PROCESSING)
    }

    @Test
    fun `a failed refresh leaves the confirmed set untouched`() = runTest {
        val f = fixture(known = setOf(ConsentPurpose.VOICE_PROFILE))
        coEvery { f.consentsApi.consents() } throws java.io.IOException("offline")

        ConsentsRepository(f.consentsApi, f.store).refresh()

        assertThat(f.store.granted.value).containsExactly(ConsentPurpose.VOICE_PROFILE)
    }
}
