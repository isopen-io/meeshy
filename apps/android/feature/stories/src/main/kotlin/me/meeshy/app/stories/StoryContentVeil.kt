package me.meeshy.app.stories

/**
 * Le voile du lecteur ([StoryLoadingOverlay] : ThumbHash flouté, puis l'affiche nette) se lève quand le fond de la slide
 * a PEINT quelque chose, comme iOS (`StoryReaderLoadingOverlay`) : une image résolue (chargée ou en échec, pour ne jamais
 * rester voilé), une vidéo à sa première image rendue. Un aplat ou un texte n'a rien à attendre.
 *
 * Une vidéo de fond se lit à sa première image et non à son tampon : l'obturateur d'ExoPlayer est transparent, et sans
 * voile on voit le noir du lecteur entre l'ouverture de la slide et cette première image.
 */
internal object StoryContentVeil {

    fun lifted(slide: StorySlideView, imageResolved: Boolean, videoFirstFrame: Boolean): Boolean = when {
        slide.backgroundVideoUrl != null -> videoFirstFrame
        slide.imageUrl != null -> imageResolved
        else -> true
    }

    /** Le spinner du voile : jamais sous une vidéo, dont l'attente est déjà dite par l'indicateur de blocage du lecteur. */
    fun spins(slide: StorySlideView): Boolean = slide.backgroundVideoUrl == null
}
