package me.meeshy.sdk.model.relation

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/** Ce qu'a rendu `GET /relations/states`. */
public sealed interface RelativeStatesAnswer {
    public data class Served(val blocks: Map<RelativeStateKind, JsonObject>) : RelativeStatesAnswer

    /** Une passerelle d'avant l'agrégat (4xx hors 401 et 429) : retenu pour la session, les routes unitaires prennent le relais. */
    public data object Unknown : RelativeStatesAnswer

    /** Une panne de la route elle-même (5xx) : les routes unitaires prennent le relais, cette fois seulement. */
    public data object Broken : RelativeStatesAnswer

    /** Réseau coupé, session refusée ou limite atteinte : treize requêtes de plus n'y changeraient rien. */
    public data object Unreachable : RelativeStatesAnswer
}

/** Ce que la vague rend à UN magasin. */
public sealed interface RelativeStateBlock {
    /** Le `data` de la route unitaire de cet état — vide quand aucun lien ne l'ouvre : le magasin ne garde personne. */
    public data class Served(val data: JsonObject) : RelativeStateBlock

    /** Bloc absent : le magasin relit SA route unitaire. */
    public data object ReadUnit : RelativeStateBlock

    /** Rien à appliquer : le magasin garde ce qu'il montre. */
    public data object Keep : RelativeStateBlock
}

/**
 * LE RATTRAPAGE UNIQUE DES ÉTATS DE PROCHES (#26644, #26659) — treize magasins demandent chacun leur état au même
 * branchement du socket ; ils attendent tous la MÊME vague, qui relit les liens, retient les états qu'un lien ouvre et
 * les lit en une requête (`GET /relations/states?kinds=…`). Aucun lien n'atteint un plancher : aucune lecture.
 *
 * Une vague n'accueille que des demandes arrivées AVANT sa lecture : un magasin prend sa marque avant de demander, donc
 * un événement reçu pendant la requête garde la main sur l'instantané. Une demande plus tardive ouvre la vague suivante.
 */
public class RelativeStatesWave(
    private val scope: CoroutineScope,
    private val viewer: () -> String?,
    private val viewerRole: () -> String?,
    private val links: suspend () -> Collection<RelationLevel>?,
    private val aggregate: suspend (Set<RelativeStateKind>) -> RelativeStatesAnswer,
) {
    private class Gathering(val viewerId: String?) {
        val kinds = mutableSetOf<RelativeStateKind>()
        val blocks = CompletableDeferred<Map<RelativeStateKind, RelativeStateBlock>>()
    }

    private val lock = Any()
    private var gathering: Gathering? = null

    @Volatile
    private var aggregateUnknown = false

    public suspend fun block(kind: RelativeStateKind): RelativeStateBlock =
        join(kind).await()[kind] ?: RelativeStateBlock.ReadUnit

    private fun join(kind: RelativeStateKind): CompletableDeferred<Map<RelativeStateKind, RelativeStateBlock>> {
        val viewerId = viewer()
        val (wave, opens) = synchronized(lock) {
            val open = gathering?.takeIf { it.viewerId == viewerId }
            val wave = open ?: Gathering(viewerId).also { gathering = it }
            wave.kinds += kind
            wave to (open == null)
        }
        if (opens) scope.launch { run(wave) }
        return wave.blocks
    }

    private suspend fun run(wave: Gathering) {
        try {
            val held = quietly { links() }
            val asked = close(wave)
            val readable = asked intersect RelativeStatesLaw.readable(held, viewerRole())
            val read = if (readable.isEmpty()) emptyMap() else read(readable)
            wave.blocks.complete((asked - readable).associateWith { NOBODY } + read)
        } finally {
            val asked = close(wave)
            wave.blocks.complete(asked.associateWith { RelativeStateBlock.Keep })
        }
    }

    /** Ferme la vague aux nouvelles demandes et rend celles qu'elle porte. */
    private fun close(wave: Gathering): Set<RelativeStateKind> = synchronized(lock) {
        if (gathering === wave) gathering = null
        wave.kinds.toSet()
    }

    private suspend fun read(kinds: Set<RelativeStateKind>): Map<RelativeStateKind, RelativeStateBlock> {
        if (aggregateUnknown) return kinds.associateWith { RelativeStateBlock.ReadUnit }
        return when (val answer = quietly { aggregate(kinds) } ?: RelativeStatesAnswer.Broken) {
            is RelativeStatesAnswer.Served -> kinds.associateWith { kind ->
                answer.blocks[kind]?.let(RelativeStateBlock::Served) ?: RelativeStateBlock.ReadUnit
            }
            RelativeStatesAnswer.Unknown -> {
                aggregateUnknown = true
                kinds.associateWith { RelativeStateBlock.ReadUnit }
            }
            RelativeStatesAnswer.Broken -> kinds.associateWith { RelativeStateBlock.ReadUnit }
            RelativeStatesAnswer.Unreachable -> kinds.associateWith { RelativeStateBlock.Keep }
        }
    }

    private suspend fun <T> quietly(read: suspend () -> T): T? = try {
        read()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        null
    }

    private companion object {
        val NOBODY: RelativeStateBlock = RelativeStateBlock.Served(RelativeStatesWire.NOBODY)
    }
}
