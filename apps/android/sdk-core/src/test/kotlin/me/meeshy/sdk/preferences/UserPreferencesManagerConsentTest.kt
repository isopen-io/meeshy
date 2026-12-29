package me.meeshy.sdk.preferences

import com.google.common.truth.Truth.assertThat
import io.mockk.coEvery
import io.mockk.coVerify
import io.mockk.coVerifyOrder
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import me.meeshy.sdk.model.voice.ConsentPurpose
import me.meeshy.sdk.net.ApiError
import me.meeshy.sdk.net.NetworkResult
import org.junit.Test

@OptIn(ExperimentalCoroutinesApi::class)
class UserPreferencesManagerConsentTest {

    @Test
    fun `the consent is granted first, then the four audio functions are switched on`() = runTest {
        val harness = UserPreferencesHarness(this)
        coEvery { harness.consents.grant(ConsentPurpose.VOICE_CLONING) } returns NetworkResult.Success(Unit)
        val manager = harness.manager()

        val result = manager.grantVoiceAutoTranslationConsent()

        assertThat(result).isEqualTo(NetworkResult.Success(Unit))
        coVerifyOrder { harness.consents.grant(ConsentPurpose.VOICE_CLONING) }
        val audio = manager.audio.value
        assertThat(audio.transcriptionEnabled).isTrue()
        assertThat(audio.audioTranslationEnabled).isTrue()
        assertThat(audio.ttsEnabled).isTrue()
        assertThat(audio.voiceProfileEnabled).isTrue()
    }

    @Test
    fun `a return that came before the account was known reads the consents once it is (#26647)`() = runTest {
        val harness = UserPreferencesHarness(this, hasSession = false)
        val manager = harness.manager()
        manager.onAppCreate()
        runCurrent()

        manager.onForeground()
        runCurrent()
        coVerify(exactly = 0) { harness.consents.refresh() }

        harness.accounts.value = "u1"
        runCurrent()
        coVerify(exactly = 1) { harness.consents.refresh() }

        manager.onForeground()
        runCurrent()
        coVerify(exactly = 1) { harness.consents.refresh() }
    }

    @Test
    fun `a process nobody opened asks nothing when its account is restored`() = runTest {
        val harness = UserPreferencesHarness(this, hasSession = false)
        harness.manager().onAppCreate()

        harness.accounts.value = "u1"
        runCurrent()

        coVerify(exactly = 0) { harness.consents.refresh() }
    }

    @Test
    fun `a refused grant changes nothing locally and queues nothing`() = runTest {
        val harness = UserPreferencesHarness(this)
        coEvery { harness.consents.grant(ConsentPurpose.VOICE_CLONING) } returns
            NetworkResult.Failure(ApiError(message = "refused", code = "FORBIDDEN"))
        val manager = harness.manager()
        val before = manager.audio.value

        val result = manager.grantVoiceAutoTranslationConsent()

        assertThat(result).isInstanceOf(NetworkResult.Failure::class.java)
        assertThat(manager.audio.value).isEqualTo(before)
        assertThat(harness.sync.pendingCategories()).isEmpty()
        coVerify(exactly = 1) { harness.consents.grant(any()) }
    }
}
