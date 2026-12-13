package me.meeshy.app.navigation.graph

import me.meeshy.app.navigation.popFrom
import me.meeshy.app.navigation.pushFrom
import android.net.Uri
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import me.meeshy.app.calls.CallJournal
import me.meeshy.app.calls.CallScreen
import me.meeshy.app.calls.CallViewModel
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.rememberProfileOpenerOverSheet
import me.meeshy.app.contacts.ContactsScreen

/**
 * Le hub téléphone (Appels et Clavier, #21588 : le journal d'appels y est l'onglet Appels) et l'écran d'appel plein
 * écran. Un rappel du journal et un appel lancé depuis le clavier partent tous deux vers [Routes.CALL].
 */
internal fun NavGraphBuilder.callNavGraph(
    navController: NavHostController,
    callViewModel: CallViewModel,
) {
    composable(Routes.CALLS) { entry ->
        ContactsScreen(
            onBack = { navController.popFrom(entry) },
            callsContent = { modifier ->
                CallJournal(
                    onRedial = { record, isVideo -> navController.pushFrom(entry, CallRoute.redial(record, isVideo)) },
                    modifier = modifier,
                )
            },
            onCall = { conversationId, name, video ->
                navController.pushFrom(entry, CallRoute.path(conversationId, name, video))
            },
            onOpenProfile = rememberProfileOpenerOverSheet(navController),
        )
    }
    composable(
        route = Routes.CALL,
        arguments = listOf(
            navArgument(CallRoute.CONVERSATION_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
            navArgument(CallRoute.PEER_NAME_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
            navArgument(CallRoute.VIDEO_ARG) { type = NavType.BoolType; defaultValue = false },
            navArgument(CallRoute.CALL_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
            navArgument(CallRoute.INCOMING_ARG) { type = NavType.BoolType; defaultValue = false },
            navArgument(CallRoute.ANSWER_ARG) { type = NavType.BoolType; defaultValue = false },
            navArgument(CallRoute.PEER_ID_ARG) { type = NavType.StringType; nullable = true; defaultValue = null },
            navArgument(CallRoute.GROUP_ARG) { type = NavType.BoolType; defaultValue = false },
        ),
    ) { entry ->
        val args = entry.arguments
        CallScreen(
            config = CallRoute.config(
                conversationId = args?.getString(CallRoute.CONVERSATION_ID_ARG)?.let(Uri::decode),
                peerName = args?.getString(CallRoute.PEER_NAME_ARG)?.let(Uri::decode),
                isVideo = args?.getBoolean(CallRoute.VIDEO_ARG),
                callId = args?.getString(CallRoute.CALL_ID_ARG)?.let(Uri::decode),
                incoming = args?.getBoolean(CallRoute.INCOMING_ARG) ?: false,
                peerId = args?.getString(CallRoute.PEER_ID_ARG)?.let(Uri::decode),
                isGroupConversation = args?.getBoolean(CallRoute.GROUP_ARG) ?: false,
            ),
            autoAnswer = args?.getBoolean(CallRoute.ANSWER_ARG) ?: false,
            // Activity-scoped instance (see the hoist above) → the CALL
            // destination re-attaches to the live call instead of spinning
            // up a nav-scoped one that would die on the next pop.
            viewModel = callViewModel,
            // « Réduire » (#17329): back to where the user was, the call kept in the pill; with
            // nothing behind the call, the conversation list. « Conversation » opens the call's chat
            // instead. popUpTo the CALL entry (inclusive) so the back stack never accumulates stale
            // call screens that a Back press could re-enter (and re-initiate).
            onMinimize = {
                val fallback = CallRoute.minimizeFallback(hasScreenBehind = navController.previousBackStackEntry != null)
                if (fallback == null) {
                    navController.popFrom(entry)
                } else {
                    navController.pushFrom(entry, fallback) {
                        popUpTo(CallRoute.PATTERN) { inclusive = true }
                        launchSingleTop = true
                    }
                }
            },
            onOpenConversation = {
                navController.pushFrom(entry, CallRoute.openConversation(callViewModel.activeConfig.conversationId)) {
                    popUpTo(CallRoute.PATTERN) { inclusive = true }
                    launchSingleTop = true
                }
            },
            onLeaveVoicemail = { conversationId ->
                navController.pushFrom(entry, CallRoute.openConversation(conversationId)) {
                    popUpTo(CallRoute.PATTERN) { inclusive = true }
                    launchSingleTop = true
                }
            },
            onClose = { navController.popFrom(entry) },
        )
    }
}
