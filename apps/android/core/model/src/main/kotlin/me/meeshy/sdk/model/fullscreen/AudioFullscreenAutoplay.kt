package me.meeshy.sdk.model.fullscreen

import me.meeshy.sdk.model.QueuedAudio

/**
 * **« Lecture automatique » du plein écran audio** (#26782, iOS `AudioFullscreenAutoplayLaw`). Elle ne décide que de la FIN
 * d'un vocal, et seulement tant que le plein écran est ouvert : le fil garde l'enchaînement des vocaux non écoutés (#14899),
 * et un « suivant » touché avance toujours.
 */
public object AudioFullscreenAutoplay {

    /** Tant que personne n'a choisi, un vocal terminé s'arrête. */
    public const val DEFAULT_ON: Boolean = false

    /** Ce qui se jouera, parmi ce que la file avait prévu : rien si elle est désactivée, sinon la suite sans les vocaux protégés. */
    public fun afterTrackEnd(upcoming: List<QueuedAudio>, isOn: Boolean): List<QueuedAudio> =
        if (isOn) upcoming.filterNot { it.isProtected } else emptyList()

    /** Un seul vocal : rien ne peut suivre, l'interrupteur ne s'offre pas. */
    public fun isOffered(pageCount: Int): Boolean = pageCount > 1

    /** Le nom s'écrit quand il tient à côté de l'interrupteur ([faceDp] : tout le reste de la pastille) ; sinon un glyphe le remplace. */
    public fun namesItself(freeDp: Float, nameDp: Float, faceDp: Float): Boolean = nameDp + faceDp <= freeDp
}
