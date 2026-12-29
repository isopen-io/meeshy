package me.meeshy.app.stories

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import me.meeshy.sdk.media.MediaIntake
import me.meeshy.sdk.media.MediaUploadItem
import me.meeshy.sdk.model.composer.ComposerMediaPlacement

/**
 * Un média choisi (sélecteur du système, prise du viseur), AVANT sa copie : [hint] se montre dans l'image du choix,
 * [describe] le précise hors du fil principal (son type, donc sa vignette), [prepare] rend la copie, `null` si elle échoue,
 * et [discard] rend ce qu'un choix jamais préparé laisserait derrière lui (le fichier d'une prise du viseur).
 */
internal class StoryMediaChoice(
    val hint: IncomingMediaHint = IncomingMediaHint(preview = null, isVideo = false),
    val describe: suspend () -> IncomingMediaHint = { hint },
    val discard: () -> Unit = {},
    val prepare: suspend () -> MediaUploadItem?,
)

/**
 * Le chemin d'un choix de médias jusqu'à la scène (R4 et R5 de #13863, #15598) : chacun prend la place que
 * [StoryComposerUploadReducer] lui donne. Seule la PRÉPARATION sur l'appareil (copie des fichiers choisis) retient
 * l'écran derrière l'espace réservé, et ✕ l'annule en rendant tout dans la même image — comme iOS, qui finit l'ajout
 * avant tout envoi (`finishSceneIntake`). Prêt, chaque média se pose sous son `cmid` et [StoryComposerBackgroundUploads]
 * envoie ses octets en arrière-plan. Un second choix pendant une préparation est refusé, et la scène le dit.
 */
internal class StoryComposerMediaPick(
    private val scope: CoroutineScope,
    private val state: MutableStateFlow<StoryComposerUiState>,
    private val uploads: StoryComposerBackgroundUploads,
    private val ids: ComposerMediaIds,
    private val record: (gesture: String?) -> Unit,
) {
    private class Pick(val items: List<MediaUploadItem>, val asBackground: Boolean, val replacing: String? = null)

    private var generation = 0

    /** Des médias déjà prêts sur l'appareil (porte d'entrée, partage) : ils se posent aussitôt. */
    fun pick(items: List<MediaUploadItem>, asBackground: Boolean, replacing: String? = null) {
        if (items.isEmpty()) return
        if (state.value.intakeBlocks) {
            refuseBusy()
            return items.forEach(MediaIntake::release)
        }
        land(Pick(items, asBackground, replacing.takeIf { asBackground }))
    }

    /**
     * Des fichiers choisis à copier sur l'appareil : leur espace réservé retient l'écran le temps des copies, menées
     * [PARALLEL_COPIES] à la fois, et chacun se pose dès que la sienne est faite, dans l'ordre du choix. Une copie qui
     * échoue n'arrête pas les autres, et la scène le dit (#26812).
     */
    fun choose(choices: List<StoryMediaChoice>, asBackground: Boolean, replacing: String?) {
        if (choices.isEmpty()) return
        val current = state.value
        if (current.intakeBlocks) {
            refuseBusy()
            return choices.forEach { it.discard() }
        }
        val landings = StoryComposerUploadReducer.landings(current, choices.size, asBackground)
        if (refusesForLimit(current, landings)) return choices.forEach { it.discard() }
        val accepted = choices.take(landings.size)
        val refused = choices.drop(landings.size).onEach { it.discard() }
        state.update { StoryComposerUploadReducer.started(it, landings, refused.size, hints = accepted.map(StoryMediaChoice::hint)) }
        val mine = ++generation
        scope.launch { accepted.forEach { describe(mine, it) } }
        scope.launch { arrive(mine, accepted, asBackground, replacing.takeIf { asBackground }) }
    }

    /** ✕ pendant la préparation : l'espace réservé part et l'écran se libère dans la même image ; la copie qui finit est rendue. */
    fun cancel() {
        if (!state.value.isPreparingMedia) return
        generation++
        state.update(StoryComposerUploadReducer::settled)
    }

    private suspend fun describe(mine: Int, choice: StoryMediaChoice) {
        val described = attempted { choice.describe() } ?: return
        if (mine == generation) state.update { StoryComposerUploadReducer.described(it, choice.hint, described) }
    }

    private suspend fun arrive(mine: Int, choices: List<StoryMediaChoice>, asBackground: Boolean, replacing: String?) = coroutineScope {
        val turns = Semaphore(PARALLEL_COPIES)
        val copies = choices.map { choice ->
            async { turns.withPermit { if (mine == generation) attempted { choice.prepare() } else null.also { choice.discard() } } }
        }
        val landed = copies.fold(0) { posed, copy ->
            val item = copy.await()
            when {
                mine != generation -> posed.also { item?.let(MediaIntake::release) }
                item == null -> posed.also { state.update(StoryComposerUploadReducer::lost) }
                else -> {
                    landNext(mine, item, asBackground && posed == 0, replacing.takeIf { posed == 0 })
                    posed + 1
                }
            }
        }
        if (mine == generation) state.update { StoryComposerUploadReducer.arrived(it, chosen = choices.size, landed = landed) }
    }

    /** Un média rejoint la place que le choix lui réservait ; toute la série ne fait qu'un cran d'historique. */
    private fun landNext(mine: Int, item: MediaUploadItem, designates: Boolean, replacing: String?) {
        val cmid = ids.next()
        state.update { StoryComposerUploadReducer.landedNext(it, cmid, item, designates) }
        replacing?.let { old -> state.update { StoryComposerBackgroundSelectionReducer.retired(it, old) } }
        record("$PICK_GESTURE$mine")
        uploads.send(listOf(PendingMediaUpload(cmid, item)))
    }

    private suspend fun <T : Any> attempted(work: suspend () -> T?): T? = try {
        work()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Throwable) {
        null
    }

    private fun refuseBusy() = state.update { it.copy(errorMessage = StoryComposerUploadReducer.INTAKE_BUSY) }

    private fun refusesForLimit(current: StoryComposerUiState, landings: List<ComposerMediaPlacement.Landing>): Boolean {
        if (landings.none { !it.newSlide } || current.deck.selectedRemainingMediaSlots > 0) return false
        state.update { it.copy(errorMessage = StoryComposerViewModel.MEDIA_LIMIT) }
        return true
    }

    private fun land(pick: Pick) {
        val current = state.value
        val landings = StoryComposerUploadReducer.landings(current, pick.items.size, pick.asBackground)
        if (refusesForLimit(current, landings)) return pick.items.forEach(MediaIntake::release)
        val accepted = pick.items.take(landings.size)
        pick.items.drop(landings.size).forEach(MediaIntake::release)
        val named = accepted.map { ids.next() to it }
        state.update { start ->
            val planned = start.copy(
                mediaLandings = landings,
                errorMessage = StoryComposerUploadReducer.SLIDES_FULL.takeIf { accepted.size < pick.items.size },
            )
            val posed = named.foldIndexed(planned) { index, acc, (cmid, item) ->
                StoryComposerUploadReducer.queued(acc, cmid, item, pick.asBackground, index)
            }
            StoryComposerUploadReducer.settled(posed)
        }
        pick.replacing?.let { old -> state.update { StoryComposerBackgroundSelectionReducer.retired(it, old) } }
        record(null)
        uploads.send(named.map { (cmid, item) -> PendingMediaUpload(cmid, item) })
    }

    private companion object {
        /** Une copie tient un tampon et un descripteur : trois à la fois remplissent la scène sans noyer l'appareil. */
        const val PARALLEL_COPIES = 3
        const val PICK_GESTURE = "media-pick-"
    }
}
