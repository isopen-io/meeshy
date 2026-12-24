package me.meeshy.ui.component

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import me.meeshy.sdk.model.ApiConversation
import me.meeshy.sdk.model.presence.ConversationPeekers
import me.meeshy.sdk.model.presence.PeekLine
import me.meeshy.sdk.model.presence.peekName
import me.meeshy.sdk.socket.ConversationPeekReporting
import me.meeshy.ui.R

/**
 * Qui épie quelle conversation (`peeking:*`), fourni à la racine de l'app. Absent (aperçus, tests) : personne n'épie,
 * donc aucun 👀 — rien n'est fabriqué.
 */
val LocalConversationPeekers = staticCompositionLocalOf<StateFlow<ConversationPeekers>?> { null }

/** Ce qui annonce au serveur qu'un aperçu est à l'écran. Absent (aperçus, tests) : rien ne part. */
val LocalConversationPeekReporting = staticCompositionLocalOf<ConversationPeekReporting?> { null }

private val Nobody: Set<String> = emptySet()

/**
 * Les membres qui épient [conversationId], jamais le lecteur lui-même. Lu AU PLUS BAS niveau et n'émet qu'au changement
 * de CETTE conversation : la ligne qui l'appelle est la seule à se recomposer.
 */
@Composable
fun rememberConversationPeekers(conversationId: String?): Set<String> {
    val peekers = LocalConversationPeekers.current ?: return Nobody
    if (conversationId.isNullOrBlank()) return Nobody
    val flow = remember(peekers, conversationId) { peekers.map { it.usersIn(conversationId) }.distinctUntilChanged() }
    val users by flow.collectAsStateWithLifecycle(initialValue = peekers.value.usersIn(conversationId))
    return users
}

/**
 * Ce que TalkBack ajoute à une conversation épiée : qui, quand il n'y en a qu'un et que [nameOf] le connaît ; sinon
 * combien. `null` quand personne n'épie.
 */
@Composable
fun conversationPeekSpoken(peekers: Set<String>, nameOf: (String) -> String? = { null }): String? {
    if (peekers.isEmpty()) return null
    val only = peekers.singleOrNull()?.let(nameOf)?.takeIf { it.isNotBlank() }
    return if (only != null) {
        stringResource(R.string.conversation_peek_a11y_named, only)
    } else {
        pluralStringResource(R.plurals.conversation_peek_a11y_count, peekers.size, peekers.size)
    }
}

/** La ligne sous le nom de l'en-tête déplié (#26295) : qui, jusqu'à deux noms connus ; sinon combien. `null` : personne. */
@Composable
fun conversationPeekLine(peekers: Set<String>, nameOf: (String) -> String?): String? =
    when (val line = PeekLine.of(peekers, nameOf)) {
        null -> null
        is PeekLine.One -> stringResource(R.string.conversation_peek_a11y_named, line.name)
        is PeekLine.Two -> stringResource(R.string.conversation_peek_line_two, line.first, line.second)
        is PeekLine.Count -> pluralStringResource(R.plurals.conversation_peek_line_count, line.count, line.count)
    }

/** Le nom servi du membre [userId], parmi les participants que porte la ligne. */
fun ApiConversation.peekerName(userId: String): String? = participants.firstOrNull { it.userId == userId }?.peekName

/**
 * Tant que ce composable est monté, le lecteur ÉPIE [conversationId] (#26259) : à poser dans un APERÇU (appui long,
 * bannière tirée), jamais à l'écran de la conversation — lui dit « est dans la conversation ». N'écrit rien de lu.
 */
@Composable
fun ReportsConversationPeeking(conversationId: String) {
    val reporting = LocalConversationPeekReporting.current ?: return
    DisposableEffect(reporting, conversationId) {
        reporting.previewShown(conversationId)
        onDispose { reporting.previewHidden(conversationId) }
    }
}
