package me.meeshy.app.conversations

import me.meeshy.sdk.model.call.ActiveCallIdentity.Presence
import me.meeshy.sdk.model.preview.ConversationActiveCall

/**
 * La ligne d'aperçu d'un appel EN COURS (#24314), miroir d'`activeCallLine` (`composeConversationPreview`, iOS
 * `ConversationPreviewComposer`) : « En appel audio » / « En appel vidéo », le compteur « N 👥 » au-delà de deux,
 * aucune durée. [glyph] et [iconKey] sont le vocabulaire du fichier de cas commun.
 */
data class RowCallLine(val text: String, val isVideo: Boolean) {

    val iconKey: String get() = if (isVideo) "call-video" else "call-audio"

    val glyph: String get() = if (isVideo) "📹" else "📞"

    companion object {
        private const val VIDEO_KIND = "video"
        private const val COUNT_SHOWN_ABOVE = 2

        /**
         * `null` quand la ligne ne dit rien de l'appel : aucun appel servi (ou sans identifiant), ligne
         * verrouillée (son contenu est masqué), ou appel qui vient de finir sur CET appareil — la pastille
         * « Joindre » disparaît alors aussi.
         */
        fun of(
            call: ConversationActiveCall?,
            isLocked: Boolean,
            presence: Presence,
            audioName: String,
            videoName: String,
        ): RowCallLine? {
            if (call == null || call.id.isBlank() || isLocked || presence == Presence.EndedHere) return null
            val isVideo = call.kind == VIDEO_KIND
            val named = if (isVideo) videoName else audioName
            val text = if (call.participantCount > COUNT_SHOWN_ABOVE) "$named ${call.participantCount} 👥" else named
            return RowCallLine(text = text, isVideo = isVideo)
        }
    }
}
