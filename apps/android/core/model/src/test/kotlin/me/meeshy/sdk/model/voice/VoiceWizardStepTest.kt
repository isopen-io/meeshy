package me.meeshy.sdk.model.voice

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.VoiceProfile
import org.junit.Test

class VoiceWizardStepTest {

    @Test
    fun `the four steps follow the iOS order`() {
        assertThat(VoiceWizardStep.entries).containsExactly(
            VoiceWizardStep.CONSENT,
            VoiceWizardStep.RECORDING,
            VoiceWizardStep.PROCESSING,
            VoiceWizardStep.COMPLETE,
        ).inOrder()
    }

    @Test
    fun `a segment is filled up to and including the current step`() {
        val reached = VoiceWizardStep.entries.map { it.isReached(VoiceWizardStep.RECORDING) }
        assertThat(reached).containsExactly(true, true, false, false).inOrder()
    }

    @Test
    fun `the consent step cannot continue until the toggle is on`() {
        assertThat(VoiceWizardState().canContinueFromConsent).isFalse()
        assertThat(VoiceWizardState(consentGiven = true).canContinueFromConsent).isTrue()
    }

    @Test
    fun `submitting starts only with the consent and never twice`() {
        assertThat(VoiceWizardState().consentSubmitted().isLoading).isFalse()
        val submitted = VoiceWizardState(consentGiven = true, error = VoiceWizardError.CONSENT).consentSubmitted()
        assertThat(submitted.isLoading).isTrue()
        assertThat(submitted.error).isNull()
        assertThat(submitted.canContinueFromConsent).isFalse()
    }

    @Test
    fun `a granted consent moves to recording and a failed one raises the consent error in place`() {
        val sending = VoiceWizardState(consentGiven = true, isLoading = true)
        assertThat(sending.consentGranted().step).isEqualTo(VoiceWizardStep.RECORDING)
        assertThat(sending.consentGranted().isLoading).isFalse()
        val failed = sending.consentFailed()
        assertThat(failed.step).isEqualTo(VoiceWizardStep.CONSENT)
        assertThat(failed.error).isEqualTo(VoiceWizardError.CONSENT)
        assertThat(failed.isLoading).isFalse()
    }

    @Test
    fun `uploading counts n over N then completes with the profile`() {
        var state = VoiceWizardState(step = VoiceWizardStep.RECORDING).uploadStarted(total = 3)
        assertThat(state.step).isEqualTo(VoiceWizardStep.PROCESSING)
        assertThat(state.totalToUpload).isEqualTo(3)
        assertThat(state.uploadFraction).isEqualTo(0f)
        state = state.sampleUploaded().sampleUploaded()
        assertThat(state.uploadedCount).isEqualTo(2)
        assertThat(state.uploadFraction).isWithin(0.001f).of(2f / 3f)
        val profile = VoiceProfile(id = "p1", sampleCount = 3)
        val done = state.uploadCompleted(profile)
        assertThat(done.step).isEqualTo(VoiceWizardStep.COMPLETE)
        assertThat(done.profile).isEqualTo(profile)
    }

    @Test
    fun `an upload failure returns to recording with the upload error`() {
        val failed = VoiceWizardState(step = VoiceWizardStep.PROCESSING, totalToUpload = 3, uploadedCount = 1).uploadFailed()
        assertThat(failed.step).isEqualTo(VoiceWizardStep.RECORDING)
        assertThat(failed.error).isEqualTo(VoiceWizardError.UPLOAD)
    }

    @Test
    fun `dismissing the alert clears the error`() {
        assertThat(VoiceWizardState(error = VoiceWizardError.UPLOAD).errorDismissed().error).isNull()
    }

    @Test
    fun `the fraction is zero when there is nothing to upload`() {
        assertThat(VoiceWizardState().uploadFraction).isEqualTo(0f)
    }
}
