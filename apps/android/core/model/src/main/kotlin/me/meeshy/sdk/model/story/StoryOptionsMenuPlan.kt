package me.meeshy.sdk.model.story

/** Une entrée du menu ⋮ du lecteur de story — miroir de `StoryOptionsMenuEntry` (iOS, `StoryViewerView+Header.swift`). */
enum class StoryOptionsMenuEntry {
    Fullscreen,
    Transcript,
    /** « Traduire » (#26316) : la feuille de traduction des textes de la story. */
    Translate,
    Share,
    Compose,
    ExportVideo,
    /** « Ajouter au Kernel » (#24654) : les médias de MA story, juste après son enregistrement. */
    KeepInKernel,
    Imager,
    Report,
    /** « Vues » (#26973) et « Visibilité… » (#26974) : la modération, sur la story d'un autre. */
    Viewers,
    ChangeVisibility,
    /** « Désactiver / Réactiver les commentaires » (#16541) : l'auteur, et la modération de la plateforme. */
    ToggleComments,
    /** « Autoriser à garder dans le Kernel » (#22821) : la coche de MA story. */
    AllowKeeping,
    Remove,
    Delete,
    Close,
}

/**
 * **La composition du menu ⋮ du lecteur** — miroir de `StoryOptionsMenuPlan` (iOS) : le même menu pour toute story,
 * en sections (lecture · fabrication · action sur la story · Fermer). Pas de bouton X dans l'en-tête : le glissé bas
 * ferme et « Fermer » est TOUJOURS la dernière entrée (accessibilité). La modération voit en plus « Vues »,
 * « Visibilité… » et « Retirer » sur la story d'un autre.
 *
 * [onlyWired] masque les entrées dont l'action n'est pas branchée (un autre lot la branche par callback) : une
 * section vidée disparaît, jamais de séparateur seul.
 */
data class StoryOptionsMenuPlan(val sections: List<List<StoryOptionsMenuEntry>>) {

    val entries: List<StoryOptionsMenuEntry> get() = sections.flatten()

    fun onlyWired(wired: Set<StoryOptionsMenuEntry>): StoryOptionsMenuPlan =
        StoryOptionsMenuPlan(
            sections
                .map { section -> section.filter { it == StoryOptionsMenuEntry.Close || it in wired } }
                .filter { it.isNotEmpty() },
        )

    companion object {
        fun resolve(
            hasStory: Boolean,
            isOwnStory: Boolean,
            hasAudioTranscript: Boolean,
            canCompose: Boolean,
            canRemove: Boolean = false,
            canToggleComments: Boolean = false,
            canKeepInKernel: Boolean = false,
            canAllowKeeping: Boolean = false,
            canTranslate: Boolean = false,
            canChangeVisibility: Boolean = false,
        ): StoryOptionsMenuPlan {
            val reading = listOfNotNull(
                StoryOptionsMenuEntry.Fullscreen,
                StoryOptionsMenuEntry.Transcript.takeIf { hasAudioTranscript },
                StoryOptionsMenuEntry.Translate.takeIf { canTranslate },
            )
            val close = listOf(StoryOptionsMenuEntry.Close)
            if (!hasStory) return StoryOptionsMenuPlan(listOf(reading, close))
            val making = buildList {
                add(StoryOptionsMenuEntry.Share)
                if (canCompose) add(StoryOptionsMenuEntry.Compose)
                add(StoryOptionsMenuEntry.ExportVideo)
                if (canKeepInKernel) add(StoryOptionsMenuEntry.KeepInKernel)
                add(StoryOptionsMenuEntry.Imager)
            }
            val toggle = listOfNotNull(StoryOptionsMenuEntry.ToggleComments.takeIf { canToggleComments })
            val acting = when {
                isOwnStory -> toggle + listOfNotNull(StoryOptionsMenuEntry.AllowKeeping.takeIf { canAllowKeeping }) + StoryOptionsMenuEntry.Delete
                canRemove -> listOfNotNull(
                    StoryOptionsMenuEntry.Report,
                    StoryOptionsMenuEntry.Viewers,
                    StoryOptionsMenuEntry.ChangeVisibility.takeIf { canChangeVisibility },
                ) + toggle + StoryOptionsMenuEntry.Remove
                else -> toggle + StoryOptionsMenuEntry.Report
            }
            return StoryOptionsMenuPlan(listOf(reading, making, acting, close))
        }
    }
}
