package me.meeshy.app.calls

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.call.CallEndReason
import me.meeshy.sdk.model.call.CallState
import org.junit.Test

class CallPictureInPictureCoordinatorTest {
    private val video = CallSessionInfo("call-1", CallConfig(peerId = "u", peerName = "Alice", isVideo = true, isOutgoing = true))
    private val audio = CallSessionInfo("call-1", CallConfig(peerId = "u", peerName = "Alice", isVideo = false, isOutgoing = true))
    private var entered = 0
    private var dismissed = 0
    private val activity = Any()

    private fun coordinator(supports: Boolean = true) = CallPictureInPictureCoordinator().apply {
        attachActivity(activity, supportsPip = supports, enter = { entered++; true }, dismiss = { dismissed++ })
    }

    private fun CallPictureInPictureCoordinator.connected(info: CallSessionInfo = video) {
        onTransition(CallState.Idle, CallState.Connected, info)
    }

    private fun uiState(video: Boolean, connected: Boolean) = CallPresenter.present(
        if (connected) CallState.Connected else CallState.Ringing(true),
        CallConfig(peerId = "u", peerName = "Alice", isVideo = video, isOutgoing = true),
        CallMedia(),
    )

    @Test
    fun `quitter l'application pendant un appel etabli entre en fenetre, audio comme video`() {
        val videoCall = coordinator().apply { connected() }
        assertThat(videoCall.onUserLeaveHint()).isTrue()

        val audioCall = coordinator().apply { connected(audio) }
        assertThat(audioCall.onUserLeaveHint()).isTrue()
        assertThat(entered).isEqualTo(2)
    }

    @Test
    fun `un appel qui se reconnecte reste vivant, il garde sa fenetre (#24156)`() {
        val reconnecting = coordinator().apply {
            connected(audio)
            onTransition(CallState.Connected, CallState.Reconnecting(attempt = 1), audio)
        }
        assertThat(reconnecting.onUserLeaveHint()).isTrue()
        assertThat(entered).isEqualTo(1)
    }

    @Test
    fun `un appel qui sonne n'entre pas`() {
        val ringing = coordinator().apply { onTransition(CallState.Idle, CallState.Ringing(true), video) }
        assertThat(ringing.onUserLeaveHint()).isFalse()
        assertThat(entered).isEqualTo(0)
    }

    @Test
    fun `sans activite inscrite ou sur un appareil sans PiP rien ne se passe`() {
        val unsupported = coordinator(supports = false).apply { connected() }
        assertThat(unsupported.requestEnter()).isFalse()

        val detached = coordinator().apply { connected(); detachActivity(activity) }
        assertThat(detached.requestEnter()).isFalse()
    }

    @Test
    fun `l'activite remplacee qui meurt apres sa remplacante ne lui retire pas la fenetre`() {
        val pip = coordinator().apply { connected() }
        var enteredByReplacement = 0
        val replacement = Any()
        pip.attachActivity(replacement, supportsPip = true, enter = { enteredByReplacement++; true })

        pip.detachActivity(activity)

        assertThat(pip.onUserLeaveHint()).isTrue()
        assertThat(enteredByReplacement).isEqualTo(1)
        assertThat(entered).isEqualTo(0)
    }

    @Test
    fun `l'action n'est proposee qu'a un appel video etabli sur un appareil compatible`() {
        val pip = coordinator()
        assertThat(pip.offersAction(uiState(video = true, connected = true))).isTrue()
        assertThat(pip.offersAction(uiState(video = false, connected = true))).isFalse()
        assertThat(pip.offersAction(uiState(video = true, connected = false))).isFalse()
        assertThat(coordinator(supports = false).offersAction(uiState(video = true, connected = true))).isFalse()
    }

    @Test
    fun `la fin de l'appel sort de la fenetre`() {
        val pip = coordinator().apply { connected(); setInPip(true) }
        assertThat(pip.inPip.value).isTrue()

        pip.onTransition(CallState.Connected, CallState.Idle, video)

        assertThat(pip.inPip.value).isFalse()
    }

    @Test
    fun `une activite lancee par l'application elle-meme n'ouvre pas la fenetre, le depart suivant si`() {
        val pip = coordinator().apply { connected() }

        pip.holdForInAppLaunch()
        assertThat(pip.onUserLeaveHint()).isFalse()
        assertThat(entered).isEqualTo(0)

        pip.releaseInAppLaunch()
        assertThat(pip.onUserLeaveHint()).isTrue()
        assertThat(entered).isEqualTo(1)
    }

    @Test
    fun `un appel qui finit pendant la fenetre la retire, un appel fini hors fenetre ne touche a rien`() {
        val inWindow = coordinator().apply { connected(); setInPip(true) }
        inWindow.onTransition(CallState.Connected, CallState.Idle, video)
        assertThat(dismissed).isEqualTo(1)

        val outside = coordinator().apply { connected() }
        outside.onTransition(CallState.Connected, CallState.Idle, video)
        assertThat(dismissed).isEqualTo(1)
    }
    @Test
    fun `un appel video en cours garde la priorite sur la fenetre d'une video, des qu'il sonne et jusqu'a sa fin`() {
        val pip = coordinator()
        assertThat(pip.videoCallInProgress).isFalse()

        pip.onTransition(CallState.Idle, CallState.Ringing(true), video)
        assertThat(pip.videoCallInProgress).isTrue()

        pip.connected()
        assertThat(pip.videoCallInProgress).isTrue()

        pip.onTransition(CallState.Connected, CallState.Ended(CallEndReason.Local), video)
        assertThat(pip.videoCallInProgress).isFalse()

        val audioCall = coordinator().apply { connected(audio) }
        assertThat(audioCall.videoCallInProgress).isFalse()

        val cleared = coordinator().apply { connected(); onCleared() }
        assertThat(cleared.videoCallInProgress).isFalse()
    }
}
