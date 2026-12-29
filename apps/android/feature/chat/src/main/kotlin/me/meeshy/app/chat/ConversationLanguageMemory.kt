package me.meeshy.app.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.sdk.chat.ComposeLanguageMemoryStore

/**
 * La dernière langue écrite dans la conversation (#26727), entre l'écran et son magasin. [restore] la rend à la
 * pastille quand la conversation s'ouvre : elle y passe sous le choix d'un brouillon repris et devant l'interface
 * ([me.meeshy.sdk.model.ComposerLanguageState.display]), et la question d'envoi se pose contre elle. [keep] écrit celle
 * qu'un texte parti vient de laisser, son code seul. Un magasin en échec ne gêne ni l'ouverture ni l'envoi : la langue
 * reste retenue tant que l'écran vit, et le prochain texte la réécrit.
 */
internal class ConversationLanguageMemory(
    private val scope: CoroutineScope,
    private val state: ChatStateAccess,
    private val conversationId: String,
    private val store: ComposeLanguageMemoryStore,
) {
    /** Une langue qu'un envoi a retenue avant la fin de la lecture n'est pas écrasée par celle du magasin. */
    suspend fun restore() {
        val stored = try {
            store.load(conversationId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            null
        } ?: return
        state.update { it.copy(composerLanguage = it.composerLanguage.copy(remembered = it.composerLanguage.remembered ?: stored)) }
    }

    /** [text] vient de partir, la pastille a déjà retenu sa langue. Un envoi sans texte n'écrit rien. */
    fun keep(text: String) {
        val language = state.value.composerLanguage.remembered?.takeIf { text.isNotBlank() } ?: return
        scope.launch {
            try {
                store.save(conversationId, language)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Best-effort like the draft: a failed write never disrupts the send.
            }
        }
    }
}
