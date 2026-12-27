package me.meeshy.sdk.model.net

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * LES DEMANDES D'UN MÊME ÉCRAN, EN UNE LECTURE (#26646) — les sections d'une fiche s'ouvrent dans la même image et demandent
 * chacune leur part ; [read] reçoit toutes les parts demandées pour une même clé pendant [gatherMillis], une fois.
 *
 * Rien n'est retenu au-delà : la demande suivante repart, donc une écriture ou un événement se relit. La lecture vit dans
 * [scope], pas chez celui qui l'a ouverte : une section qui part n'emporte pas la réponse des autres.
 */
public class GatheredRead<K, P, A : Any>(
    private val scope: CoroutineScope,
    private val gatherMillis: Long = GATHER_MILLIS,
    private val read: suspend (key: K, parts: Set<P>) -> Map<P, A>,
) {
    private class Sheet<P, A> {
        val parts = mutableSetOf<P>()
        val answers = CompletableDeferred<Map<P, A>>()
    }

    private val lock = Any()
    private val open = mutableMapOf<K, Sheet<P, A>>()

    /** `null` : la lecture n'a rien rendu pour [part]. */
    public suspend fun ask(key: K, part: P): A? = join(key, part).await()[part]

    private fun join(key: K, part: P): CompletableDeferred<Map<P, A>> {
        val (sheet, opens) = synchronized(lock) {
            val held = open[key]
            val sheet = held ?: Sheet<P, A>().also { open[key] = it }
            sheet.parts += part
            sheet to (held == null)
        }
        if (opens) scope.launch { run(key, sheet) }
        return sheet.answers
    }

    private suspend fun run(key: K, sheet: Sheet<P, A>) {
        try {
            delay(gatherMillis)
            sheet.answers.complete(read(key, close(key, sheet)))
        } finally {
            close(key, sheet)
            sheet.answers.complete(emptyMap())
        }
    }

    private fun close(key: K, sheet: Sheet<P, A>): Set<P> = synchronized(lock) {
        if (open[key] === sheet) open -= key
        sheet.parts.toSet()
    }

    public companion object {
        /** Une image : les sections d'une même fiche se composent ensemble. */
        public const val GATHER_MILLIS: Long = 16L
    }
}
