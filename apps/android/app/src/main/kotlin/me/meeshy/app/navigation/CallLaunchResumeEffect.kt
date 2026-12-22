package me.meeshy.app.navigation

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.navigation.NavHostController
import me.meeshy.app.calls.CallLaunchResumeViewModel
import me.meeshy.app.calls.CallStatus
import me.meeshy.app.calls.CallViewModel

// #24466 — app relancée pendant un appel que le serveur tient encore : à la première socket connectée, la
// ligne vivante où quelqu'un attend est rejointe seule (iOS `CallLaunchResume`), par le chemin « Rejoindre » du fil.
@Composable
internal fun CallLaunchResumeEffect(
    isAuthenticated: Boolean,
    launchResumeViewModel: CallLaunchResumeViewModel,
    callViewModel: CallViewModel,
    navController: NavHostController,
) {
    LaunchedEffect(isAuthenticated) {
        if (!isAuthenticated) return@LaunchedEffect
        launchResumeViewModel.resumes(isIdle = { callViewModel.state.value.status == CallStatus.IDLE }).collect { resume ->
            navController.navigateSingleTop(
                CallRoute.incoming(
                    callId = resume.callId,
                    conversationId = resume.conversationId,
                    callerName = resume.peerName,
                    isVideo = resume.isVideo,
                    autoAnswer = true,
                    callerId = resume.peerId,
                    isGroupConversation = resume.isGroupConversation,
                ),
            )
        }
    }
}
