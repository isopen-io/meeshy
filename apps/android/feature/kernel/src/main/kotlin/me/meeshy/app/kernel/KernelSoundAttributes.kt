package me.meeshy.app.kernel

import android.media.AudioAttributes
import android.os.Build

/** Le son du coffre, comme son image, ne se capture pas : ni enregistreur d'écran, ni autre appli (dès l'API 29). */
internal fun kernelSoundAttributes(): AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(AudioAttributes.CONTENT_TYPE_MOVIE)
    .apply { if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) setAllowedCapturePolicy(AudioAttributes.ALLOW_CAPTURE_BY_NONE) }
    .build()
