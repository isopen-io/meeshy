package me.meeshy.app.navigation.graph

import me.meeshy.app.navigation.isOnTop
import me.meeshy.app.navigation.popFrom
import me.meeshy.app.navigation.pushFrom
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import me.meeshy.app.calls.CallBannerRevealHost
import me.meeshy.app.calls.CallJournal
import me.meeshy.app.calls.CallScreen
import me.meeshy.app.calls.CallViewModel
import me.meeshy.app.navigation.AppNavigator
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.LocalAppNavigator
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
        arguments = CallRoute.navArguments,
    ) { entry ->
        val args = entry.arguments
        val navigator = LocalAppNavigator.current
        // #24325 — parti de la bannière étirée, l'écran grandit depuis son cadre.
        CallBannerRevealHost {
            CallScreen(
                config = CallRoute.config(args),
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
                onOpenConversation = { navController.leaveCallFor(entry, callViewModel.activeConfig.conversationId, navigator) },
                onLeaveVoicemail = { conversationId -> navController.leaveCallFor(entry, conversationId, navigator) },
                onClose = { navController.popFrom(entry) },
            )
        }
    }
}

/**
 * De l'appel [entry] à sa conversation : l'écran d'appel se retire, puis la conversation qu'il recouvrait se rejoint
 * (#26637) et une autre s'empile. La poser en `launchSingleTop` changeait sur place le sujet de celle d'en dessous. Sans
 * conversation connue, ou sans rien derrière l'appel, l'écran d'appel est remplacé ([CallRoute.openConversation]).
 */
internal fun NavHostController.leaveCallFor(entry: NavBackStackEntry, conversationId: String, navigator: AppNavigator?) {
    if (!isOnTop(entry)) return
    if (navigator == null || conversationId.isBlank() || previousBackStackEntry == null) {
        navigate(CallRoute.openConversation(conversationId)) {
            popUpTo(CallRoute.PATTERN) { inclusive = true }
            launchSingleTop = true
        }
        return
    }
    popBackStack()
    navigator.openConversation(conversationId)
}
