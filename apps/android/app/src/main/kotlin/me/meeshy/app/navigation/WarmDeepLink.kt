package me.meeshy.app.navigation

import android.content.Intent
import android.net.Uri
import androidx.navigation.NavController
import androidx.navigation.NavDeepLinkRequest
import me.meeshy.app.chat.ChatViewModel

/**
 * Un lien reçu app OUVERTE (`MainActivity.onNewIntent`) se rejoue dans la navigation en place,
 * comme `.onOpenURL` d'iOS. Pas par `NavController.handleDeepLink`, qui RECRÉE toute la tâche
 * (`TaskStackBuilder`, l'activité est terminée) dès que l'intent porte `FLAG_ACTIVITY_NEW_TASK` —
 * ce que posent le navigateur, le lanceur d'icône et `adb` — et perd l'état de l'écran ouvert.
 * L'adresse est résolue par les `navDeepLink` du graphe (les mêmes qu'au démarrage à froid) et
 * poussée sur la liste : le retour revient à la liste, un second lien remplace le premier. Le Flux ouvert
 * dessous est mis de côté avec son état ([setFeedAside]) : le bouton Flux le rend à la même place (#16676).
 */
internal object WarmDeepLink {
    /** L'adresse à rejouer, ou `null` quand l'intent n'est pas un lien (un toucher de notification a son propre chemin). */
    fun replayable(intent: Intent): Uri? =
        intent.takeIf { it.action == Intent.ACTION_VIEW }?.data

    /** Un lien que l'écran visiteur a mis en attente attend un COMPTE (JWT) ; une session d'invité ne le consomme pas (#13530). */
    fun mayReplay(isAuthenticated: Boolean, hasAccount: Boolean, awaitsAccount: Boolean): Boolean =
        isAuthenticated && (hasAccount || !awaitsAccount)

    /** `false` quand aucune destination du graphe ne porte cette adresse. [navigator] rejoint la conversation déjà ouverte (#26637). */
    fun open(navController: NavController, uri: Uri, navigator: AppNavigator? = null): Boolean {
        val chat = conversationOf(uri)
        if (navigator == null || chat == null) return navController.navigateOverConversations(NavDeepLinkRequest.Builder.fromUri(uri).build())
        navigator.openConversation(chat.conversationId, chat.messageId) { route -> navController.navigateOverConversations(route) }
        return true
    }

    /**
     * La conversation d'un raccourci, d'un widget ou d'un lien (`meeshy://conversation/<id>`) ; `null` avec un brouillon
     * (`?draft=`), que seule l'adresse porte, et pour toute autre adresse.
     */
    internal fun conversationOf(uri: Uri): ChatRouteArgs.Target? {
        val id = uri.pathSegments.singleOrNull()?.takeIf { it.isNotBlank() }
        if (id == null || uri.scheme != "meeshy" || uri.host !in CONVERSATION_HOSTS) return null
        if (uri.getQueryParameter(ChatViewModel.DRAFT_ARG) != null) return null
        return ChatRouteArgs.Target(id, uri.getQueryParameter(ChatRouteArgs.HIGHLIGHT_MESSAGE_ID))
    }

    /** Les adresses d'une conversation que le graphe lit (`Routes.CHAT_DEEP_LINK` et ses trois sœurs). */
    private val CONVERSATION_HOSTS = setOf("chat", "conversation", "conversations", "c")
}
