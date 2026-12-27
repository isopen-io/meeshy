package me.meeshy.app.chat

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * L'ouverture de la communauté d'un salon, pour la portée « @ » (#24605, miroir d'iOS `servedOpenness`) :
 * seul `GET /conversations/:id` la sert (ce champ seul est demandé, #26658), et la ligne de liste que l'écran observe la tait. [readOnce] la lit
 * une fois, au premier « @ » ; [remember] garde celle qu'une ligne servie porte, pour qu'un balayage de liste
 * qui la tait ne l'efface pas. Un échec de lecture ne rend rien : la portée reste celle des membres, et le
 * prochain « @ » redemande.
 */
internal class MentionOpennessReader(
    private val scope: CoroutineScope,
    private val conversationId: String,
    private val read: suspend (String) -> Boolean?,
) {
    private val served = MutableStateFlow<Boolean?>(null)
    val known: StateFlow<Boolean?> = served.asStateFlow()
    private var reading: Job? = null

    fun remember(value: Boolean?) {
        if (value != null) served.value = value
    }

    fun readOnce() {
        if (served.value != null || reading?.isActive == true) return
        reading = scope.launch {
            val open = try {
                read(conversationId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
            if (open != null && served.value == null) served.value = open
        }
    }
}
