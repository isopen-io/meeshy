package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import org.junit.Test

class CallFeedbackPolicyTest {
    private fun ask(
        seconds: Long = 60,
        reason: CallEndReason = CallEndReason.Local,
        troubled: Boolean = false,
        random: Double = 0.9,
    ) = CallFeedbackPolicy.shouldAsk(seconds, reason, troubled, random)

    @Test
    fun `a call shorter than 10 seconds never asks, even troubled or lost`() {
        assertThat(ask(seconds = 9, random = 0.0)).isFalse()
        assertThat(ask(seconds = 9, reason = CallEndReason.ConnectionLost)).isFalse()
        assertThat(ask(seconds = 9, troubled = true)).isFalse()
    }

    @Test
    fun `exactly 10 seconds is long enough`() {
        assertThat(ask(seconds = 10, random = 0.0)).isTrue()
    }

    @Test
    fun `a lost connection always asks`() {
        assertThat(ask(reason = CallEndReason.ConnectionLost, random = 0.99)).isTrue()
    }

    @Test
    fun `a troubled call always asks`() {
        assertThat(ask(troubled = true, random = 0.99)).isTrue()
        assertThat(ask(reason = CallEndReason.Remote, troubled = true, random = 0.99)).isTrue()
    }

    @Test
    fun `the draw decides a quiet call, strictly under 0_2`() {
        assertThat(ask(random = 0.19)).isTrue()
        assertThat(ask(random = 0.21)).isFalse()
        assertThat(ask(random = 0.2)).isFalse()
    }

    @Test
    fun `a call that never happened never asks`() {
        listOf(CallEndReason.Rejected, CallEndReason.Missed, CallEndReason.Failed("x")).forEach {
            assertThat(ask(reason = it, troubled = true, random = 0.0)).isFalse()
        }
    }

    @Test
    fun `a second prompt within 24 hours is refused, the next day allowed`() {
        val first = 1_000_000L
        assertThat(CallFeedbackPolicy.cooldownAllows(null, first)).isTrue()
        assertThat(CallFeedbackPolicy.cooldownAllows(first, first + CallFeedbackPolicy.COOLDOWN_MS - 1)).isFalse()
        assertThat(CallFeedbackPolicy.cooldownAllows(first, first + CallFeedbackPolicy.COOLDOWN_MS)).isTrue()
    }

    @Test
    fun `a stored date in the future does not lock the prompt out`() {
        assertThat(CallFeedbackPolicy.cooldownAllows(lastPromptAtMs = 5_000L, nowMs = 1_000L)).isTrue()
    }

    @Test
    fun `an audio call offers audio reasons only`() {
        assertThat(CallFeedbackPolicy.issues(isVideo = false)).containsExactly(
            CallFeedbackIssue.AUDIO_QUALITY, CallFeedbackIssue.ECHO, CallFeedbackIssue.DROPPED, CallFeedbackIssue.OTHER,
        ).inOrder()
    }

    @Test
    fun `a video call offers video and sync reasons too`() {
        assertThat(CallFeedbackPolicy.issues(isVideo = true)).containsExactly(
            CallFeedbackIssue.AUDIO_QUALITY, CallFeedbackIssue.VIDEO_QUALITY, CallFeedbackIssue.ECHO,
            CallFeedbackIssue.DROPPED, CallFeedbackIssue.SYNC, CallFeedbackIssue.OTHER,
        ).inOrder()
    }

    @Test
    fun `a good rating drops its reasons, a bad one keeps them`() {
        assertThat(CallFeedbackPolicy.feedback("c", 4, listOf(CallFeedbackIssue.ECHO))!!.issues).isEmpty()
        assertThat(CallFeedbackPolicy.feedback("c", 3, listOf(CallFeedbackIssue.ECHO))!!.issues)
            .containsExactly(CallFeedbackIssue.ECHO)
        assertThat(CallFeedbackPolicy.feedback("c", 0, emptyList())).isNull()
        assertThat(CallFeedbackPolicy.feedback("", 3, emptyList())).isNull()
    }
}
