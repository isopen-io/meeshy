package me.meeshy.app.stories

import me.meeshy.sdk.model.StoryItem
import me.meeshy.sdk.model.StorySourceWindowMs
import me.meeshy.sdk.model.net.MediaRequestCredential
import me.meeshy.sdk.model.scene.export.StoryExportSlideSource
import me.meeshy.sdk.model.scene.export.StoryExportSoundObject
import me.meeshy.sdk.model.scene.export.StoryExportSoundRole
import me.meeshy.sdk.model.scene.export.StoryExportTimeline
import me.meeshy.sdk.util.resolveMediaUrl

/**
 * Une scène à exporter : ce qu'elle fait entendre ([subject]) et sa projection ([slide]), celle que le lecteur peint. Une story
 * en est une ; un post à scène ou un réel en porte une par scène, rendues l'une après l'autre (#13896).
 */
data class StoryExportScene(val subject: StoryExportSubject, val slide: StorySlideView) {
    companion object {
        private const val VIDEO = "video"

        fun of(item: StoryItem, slide: StorySlideView, apiBaseUrl: String?): StoryExportScene =
            StoryExportScene(StoryExportSubject.of(item, slide, apiBaseUrl), slide.withOriginalImages(item, apiBaseUrl))
    }
}

/**
 * La projection telle qu'elle s'EXPORTE (#26656) : le lecteur peint la variante à la taille de l'écran, la vidéo enregistrée
 * ou partagée peint le fichier d'origine que [item] porte encore.
 */
internal fun StorySlideView.withOriginalImages(item: StoryItem, apiBaseUrl: String?): StorySlideView {
    val originals = item.media.flatMap { piece ->
        val original = piece.url?.let { resolveMediaUrl(it, apiBaseUrl) } ?: return@flatMap emptyList()
        piece.imageVariants.map { resolveMediaUrl(it.url, apiBaseUrl) to original }
    }.toMap()
    if (originals.isEmpty()) return this
    return copy(
        imageUrl = imageUrl?.let { originals[it] ?: it },
        foregroundMedia = foregroundMedia.map { layer -> originals[layer.url]?.let { layer.copy(url = it) } ?: layer },
    )
}

/**
 * Ce qu'une story exporte : ses objets sonores à l'adresse où le lecteur les joue, et sa vidéo de fond avec la fenêtre
 * que l'auteur a taillée. Une story héritée, qui ne nomme aucun objet sonore, exporte la piste et la vidéo que la
 * projection lui a résolues.
 */
data class StoryExportSubject(
    val source: StoryExportSlideSource,
    val backgroundVideo: String?,
    val backgroundWindow: StorySourceWindowMs?,
    /** La vidéo de fond tourne-t-elle, comme le lecteur la projette ? Sinon elle se lit une fois puis tient sa dernière image. */
    val backgroundLoop: Boolean = true,
) {
    /**
     * Les adresses des vidéos POSÉES (#13897) : leurs images entrent dans la vidéo rendue, pas seulement leur son — elles se
     * rapatrient donc comme la vidéo de fond, et un échec arrête l'export plutôt que de rendre une scène qui n'est pas la sienne.
     */
    val placedVideos: List<String>
        get() = source.effects?.mediaObjects.orEmpty()
            .filter { it.mediaType.equals(VIDEO, ignoreCase = true) && !it.isBackground }
            .mapNotNull { source.soundSources[it.id] }

    val downloads: List<String>
        get() = (listOfNotNull(backgroundVideo) + source.soundSources.values + listOfNotNull(source.legacyBackgroundTrack, source.legacyBackgroundVideo))
            .distinct()

    companion object {
        private const val VIDEO = "video"

        fun of(item: StoryItem, slide: StorySlideView, apiBaseUrl: String?): StoryExportSubject {
            val effects = item.storyEffects
            val objects = effects?.let(StoryExportTimeline::soundObjects).orEmpty()
            val sources = objects.mapNotNull { sound -> address(item, sound, apiBaseUrl)?.let { sound.id to it } }.toMap()
            val roles = objects.map { it.role }.toSet()
            return StoryExportSubject(
                source = StoryExportSlideSource(
                    effects = effects,
                    soundSources = sources,
                    legacyBackgroundTrack = slide.backgroundAudioUrl.takeUnless { StoryExportSoundRole.BACKGROUND_TRACK in roles },
                    legacyBackgroundVideo = slide.backgroundVideoUrl.takeUnless { StoryExportSoundRole.BACKGROUND_VIDEO in roles },
                ),
                backgroundVideo = slide.backgroundVideoUrl,
                backgroundWindow = slide.backgroundVideoWindow,
                backgroundLoop = slide.backgroundLoop,
            )
        }

        private fun address(item: StoryItem, sound: StoryExportSoundObject, apiBaseUrl: String?): String? {
            val piece = item.media.firstOrNull { it.id == sound.postMediaId && sound.postMediaId.isNotBlank() }?.url
            val video = sound.role == StoryExportSoundRole.BACKGROUND_VIDEO || sound.role == StoryExportSoundRole.FOREGROUND_VIDEO
            if (video) return (sound.mediaUrl ?: piece)?.takeIf { it.isNotBlank() }?.let { resolveMediaUrl(it, apiBaseUrl) }
            return piece?.takeIf { it.isNotBlank() }?.let { resolveMediaUrl(it, apiBaseUrl) }
                ?: MediaRequestCredential.libraryAudioUrl(sound.mediaUrl, apiBaseUrl)
        }
    }
}
