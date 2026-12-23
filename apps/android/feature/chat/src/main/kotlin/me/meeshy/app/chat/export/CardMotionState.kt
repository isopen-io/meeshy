package me.meeshy.app.chat.export

import android.graphics.Bitmap
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.File
import me.meeshy.sdk.model.imagine.CardClipWindow

/** Un média ramené sur l'appareil, et la durée que son fichier dit. */
internal class CardLocalMedia(val file: File, val seconds: Double?)

/** L'aperçu qui joue : l'instant de l'extrait et l'image de la vidéo qui joue. */
internal class CardPreviewFrame(val moment: CardMoment, val pictures: Map<String, Bitmap>, val playing: Set<String>)

/** Ce qui s'anime dans la sortie choisie : le média du passage, et la vidéo choisie en fond. */
internal class CardMoving(val output: CardOutputKind, val outputs: List<CardOutputKind>, val playable: CardPlayable?, val excerpt: CardExcerpt?, val backdrop: CardPlayable?) {
    val animates: Boolean get() = output.clip != null

    /** Le passage d'un SON se lit sur son lecteur : la carte se peint avec. */
    val soundWindow: CardClipWindow? get() = excerpt?.window.takeIf { playable?.isVideo == false }

    /** Ce qu'il faut avoir sur l'appareil pour écrire cette sortie. */
    val needed: List<CardPlayable> get() = if (animates) listOfNotNull(playable, backdrop) else emptyList()
}

/** La sortie voulue, le passage réglé pour chaque média et chaque sortie, et les fichiers ramenés. */
@Stable
internal class CardMotionState {
    private var wanted by mutableStateOf(CardOutputKind.IMAGE)
    private var clips by mutableStateOf<Map<Pair<CardOutputKind, String>, CardClipChoice>>(emptyMap())

    /** Par adresse ; `null` : le fichier ne se lit pas. Une adresse absente est encore en route. */
    var files by mutableStateOf<Map<String, CardLocalMedia?>>(emptyMap())
        private set

    /** L'onde de chaque son lu, par adresse. */
    var levels by mutableStateOf<Map<String, List<Double>>>(emptyMap())
        private set

    var frame by mutableStateOf<CardPreviewFrame?>(null)

    fun choose(output: CardOutputKind) {
        wanted = output
    }

    fun choose(moving: CardMoving, choice: CardClipChoice) {
        val id = moving.playable?.id ?: return
        clips = clips + ((moving.output to id) to choice)
    }

    fun hold(url: String, media: CardLocalMedia?) {
        files = files + (url to media)
    }

    fun hear(url: String, values: List<Double>) {
        levels = levels + (url to values)
    }

    /** Le son tel que son fichier le dit : sa vraie durée, son onde. */
    fun heard(sound: CardSound): CardSound =
        sound.copy(durationSeconds = files[sound.url]?.seconds ?: sound.durationSeconds, levels = levels[sound.url] ?: sound.levels)

    fun moving(card: ImagerCard, scrolls: Boolean, backdrop: CardBackdrop?): CardMoving {
        val film = backdrop?.media?.takeIf { it.kind == CardMediaKind.VIDEO }?.let { CardPlayable(it.id, it.url, it.durationSeconds, isVideo = true) }
        val playable = CardMotion.playable(card)
        val outputs = CardMotion.outputs(playable, scrolls, film != null)
        val output = wanted.takeIf { it in outputs } ?: CardOutputKind.IMAGE
        val clip = output.clip ?: return CardMoving(output, outputs, null, null, null)
        val excerpt = playable?.let { CardMotion.excerpt(clip, files[it.url]?.seconds ?: it.seconds, clips[output to it.id]) }
        return CardMoving(output, outputs, playable, excerpt, film)
    }

    fun settled(moving: CardMoving): Boolean = moving.needed.all { it.url in files }
}
