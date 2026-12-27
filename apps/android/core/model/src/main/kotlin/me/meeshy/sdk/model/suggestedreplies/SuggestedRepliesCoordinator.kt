package me.meeshy.sdk.model.suggestedreplies

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** La rangée de réponses suggérées sous le dernier message reçu [anchorId]. */
public data class SuggestedRepliesRow(val anchorId: String, val replies: List<SuggestedReply>)

/**
 * La révélation des réponses suggérées (#22909, #22923) : UNE liste par ancre (le dernier message reçu), jamais plus.
 *
 * Pour une ancre nouvelle, le moteur local rédige ([draft]) pendant au plus [deadlineMillis] : sa réponse passe la loi de
 * sortie, complétée par le plancher ; s'il se tait, échoue ou n'a pas répondu à l'échéance, c'est le plancher seul ; et si
 * rien ne passe, il n'y a rien. Une fois révélée, la liste ne change plus jusqu'à l'ancre suivante : elle se cache tant que
 * le composeur n'est pas vide ou que l'ancre n'est pas à l'écran, et revient telle quelle.
 *
 * Elle MEURT, sans être rédigée à nouveau pour cette ancre, quand un contenu protégé qui l'a nourrie n'est plus admis
 * (re-scellé, re-voilé, expiré), quand l'ancre expire, ou quand le régime de chiffrement change. La première frappe, un
 * nouveau message, un changement de régime et [clear] (départ de l'écran) annulent la rédaction en cours, dont le résultat
 * est alors ignoré. Tout vit en mémoire.
 *
 * À appeler depuis un seul fil (celui de [scope]) : l'état n'est pas partagé entre fils.
 */
public class SuggestedRepliesCoordinator(
    private val scope: CoroutineScope,
    private val now: () -> Long,
    private val deadlineMillis: Long = DEADLINE_MILLIS,
    private val draft: suspend (SuggestedReplyContext, String) -> List<SuggestedReplyCandidate>,
) {
    private val shown = MutableStateFlow<SuggestedRepliesRow?>(null)
    public val row: StateFlow<SuggestedRepliesRow?> = shown.asStateFlow()

    private class Revealed(val anchorId: String, val row: SuggestedRepliesRow?, val protectedIds: Set<String>, val expiry: Job?)

    private var revealed: Revealed? = null
    private var pending: Job? = null
    private var pendingAnchor: String? = null
    private var spentAnchor: String? = null
    private var regime: String? = null
    private var regimeKnown = false

    public fun submit(input: SuggestedRepliesPlanInput, regime: String?) {
        if (regimeKnown && regime != this.regime) kill()
        this.regime = regime
        regimeKnown = true
        when (val plan = SuggestedReplyPlanner.plan(input)) {
            is SuggestedRepliesPlan.Silent -> silence(plan.reason)
            is SuggestedRepliesPlan.Suggest -> suggest(plan, input.items.last().text)
        }
    }

    /** Le départ de l'écran : rien ne reste, ni rédaction en cours, ni liste. */
    public fun clear() {
        cancelPending()
        revealed?.expiry?.cancel()
        revealed = null
        spentAnchor = null
        shown.value = null
    }

    private fun silence(reason: SuggestedReplySilenceReason) {
        cancelPending()
        shown.value = null
        if (reason !in TRANSIENT) kill()
    }

    private fun suggest(plan: SuggestedRepliesPlan.Suggest, incomingText: String?) {
        if (plan.anchorId == spentAnchor) {
            cancelPending()
            shown.value = null
            return
        }
        val current = revealed
        if (current != null && current.anchorId == plan.anchorId) {
            if (!plan.context.protectedIds.containsAll(current.protectedIds)) return kill()
            shown.value = current.row
            return
        }
        if (current != null) forget()
        shown.value = null
        if (pendingAnchor == plan.anchorId && pending?.isActive == true) return
        cancelPending()
        pendingAnchor = plan.anchorId
        pending = scope.launch { reveal(plan, incomingText) }
    }

    private suspend fun reveal(plan: SuggestedRepliesPlan.Suggest, incomingText: String?) {
        val candidates = coroutineDraft(plan)
        val replies = SuggestedReplyOutput.accept(candidates, plan.replyLanguage, incomingText, plan.floor)
        val row = replies?.let { SuggestedRepliesRow(plan.anchorId, it) }
        revealed = Revealed(plan.anchorId, row, plan.context.protectedIds.toSet(), expiry(plan))
        pendingAnchor = null
        shown.value = row
    }

    private suspend fun coroutineDraft(plan: SuggestedRepliesPlan.Suggest): List<SuggestedReplyCandidate> {
        if (plan.context.entries.isEmpty()) return emptyList()
        val drafting = scope.async {
            try {
                draft(plan.context, plan.replyLanguage)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                emptyList()
            }
        }
        val answer = try {
            withTimeoutOrNull(deadlineMillis) { drafting.await() }
        } finally {
            drafting.cancel()
        }
        return answer.orEmpty()
    }

    private fun expiry(plan: SuggestedRepliesPlan.Suggest): Job? {
        val deadline = plan.context.expiresAt ?: return null
        return scope.launch {
            delay((deadline - now()).coerceAtLeast(0))
            if (revealed?.anchorId == plan.anchorId) kill()
        }
    }

    /** La liste de l'ancre courante meurt, et cette ancre ne sera plus rédigée. */
    private fun kill() {
        cancelPending()
        revealed?.let { spentAnchor = it.anchorId }
        forget()
        shown.value = null
    }

    private fun forget() {
        revealed?.expiry?.cancel()
        revealed = null
    }

    private fun cancelPending() {
        pending?.cancel()
        pending = null
        pendingAnchor = null
    }

    public companion object {
        /** L'échéance du modèle local, au-delà de laquelle le plancher se montre seul. */
        public const val DEADLINE_MILLIS: Long = 1_500L

        /** Les silences qui CACHENT la liste sans la tuer : elle revient telle quelle. */
        private val TRANSIENT: Set<SuggestedReplySilenceReason> =
            setOf(SuggestedReplySilenceReason.ComposerNotEmpty, SuggestedReplySilenceReason.AnchorNotDisplayed)
    }
}
