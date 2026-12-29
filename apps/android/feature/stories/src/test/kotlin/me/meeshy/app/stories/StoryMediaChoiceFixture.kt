package me.meeshy.app.stories

import me.meeshy.sdk.media.MediaUploadItem

/** Un seul fichier choisi, dont [prepare] est la copie. */
internal fun chosen(prepare: suspend () -> MediaUploadItem?): List<StoryMediaChoice> = listOf(StoryMediaChoice(prepare = prepare))
