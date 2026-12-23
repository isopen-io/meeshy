package me.meeshy.app.chat.export

import me.meeshy.sdk.model.imagine.CardKind

/** Un pictogramme de la carte : ceux de la carte d'un contenu Meeshy, plus la lecture et la note. */
enum class CardGlyph {
    POST, REEL, STORY, MOOD, COMMENT, LIKES, FAVORITES, PLAY, NOTE,
    ;

    companion object {
        fun of(kind: CardKind): CardGlyph = when (kind) {
            CardKind.POST -> POST
            CardKind.REEL -> REEL
            CardKind.STORY -> STORY
            CardKind.MOOD -> MOOD
            CardKind.COMMENT -> COMMENT
        }
    }
}
