package me.meeshy.sdk.suggestedreplies

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyCandidate
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyContext
import me.meeshy.sdk.model.suggestedreplies.SuggestedReplyPrompt

/**
 * Un moteur qui rédige des réponses suggérées SUR L'APPAREIL (#22923). Rien ne sort de l'appareil : ni le contexte, ni les
 * propositions. Aucune panne ne remonte : une liste vide dit « rien », et l'appelant montre le plancher ou rien. Les
 * propositions sont BRUTES : elles passent la loi de sortie (`SuggestedReplyOutput`) avant d'être montrées.
 */
interface SuggestedReplyEngine {
    val engineName: String

    suspend fun propose(context: SuggestedReplyContext, replyLanguage: String): List<SuggestedReplyCandidate>
}

/** Sans modèle local : le plancher, ou rien. */
object UnavailableSuggestedReplyEngine : SuggestedReplyEngine {
    override val engineName: String = "unavailable"

    override suspend fun propose(context: SuggestedReplyContext, replyLanguage: String): List<SuggestedReplyCandidate> = emptyList()
}

/** Une session du modèle local, ouverte pour UNE inférence puis toujours fermée. */
internal interface LocalPromptSession {
    /** Le modèle est-il DÉJÀ sur l'appareil, prêt à répondre ? Rien n'est téléchargé pour le savoir. */
    suspend fun isAvailable(): Boolean

    suspend fun generate(prompt: String): String?

    fun close()
}

/**
 * Le moteur d'un modèle local derrière [LocalPromptSession] : une inférence à la fois, seulement dans une langue de
 * [languages] et si le modèle est disponible, la session fermée quoi qu'il arrive, la réponse TEXTE lue par
 * `SuggestedReplyPrompt.parse`. Les instructions fixes précèdent la conversation. Rien n'est journalisé.
 */
internal class LocalModelSuggestedReplyEngine(
    override val engineName: String,
    private val languages: Set<String>,
    private val openSession: () -> LocalPromptSession,
    private val dispatcher: CoroutineDispatcher = Dispatchers.Default,
) : SuggestedReplyEngine {

    private val single = Mutex()

    override suspend fun propose(context: SuggestedReplyContext, replyLanguage: String): List<SuggestedReplyCandidate> {
        if (context.entries.isEmpty()) return emptyList()
        if (suggestedReplyBaseLanguage(replyLanguage) !in languages) return emptyList()
        return single.withLock { withContext(dispatcher) { proposeOnce(context, replyLanguage) } }
    }

    private suspend fun proposeOnce(context: SuggestedReplyContext, replyLanguage: String): List<SuggestedReplyCandidate> {
        val session = try {
            openSession()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            return emptyList()
        }
        return try {
            if (!session.isAvailable()) return emptyList()
            SuggestedReplyPrompt.parse(session.generate(prompt(context, replyLanguage)).orEmpty())
        } catch (e: CancellationException) {
            throw e
        } catch (_: Throwable) {
            emptyList()
        } finally {
            runCatching { session.close() }
        }
    }

    private fun prompt(context: SuggestedReplyContext, replyLanguage: String): String =
        SuggestedReplyPrompt.instructions(replyLanguage) + "\n\n" + SuggestedReplyPrompt.prompt(context, replyLanguage)
}
