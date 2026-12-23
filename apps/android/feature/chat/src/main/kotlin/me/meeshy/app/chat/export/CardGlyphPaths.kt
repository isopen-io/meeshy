package me.meeshy.app.chat.export

import android.graphics.Path
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.VectorGroup
import androidx.compose.ui.graphics.vector.VectorNode
import androidx.compose.ui.graphics.vector.VectorPath
import androidx.compose.ui.graphics.vector.toPath
import java.util.concurrent.ConcurrentHashMap
import me.meeshy.ui.icons.MeeshyIcons

/** Le tracé d'un pictogramme, dans une boîte de [side] : celui des icônes de l'application. */
internal class CardGlyphPath(val path: Path, val side: Float)

internal object CardGlyphPaths {
    private val read = ConcurrentHashMap<CardGlyph, CardGlyphPath>()

    fun of(glyph: CardGlyph): CardGlyphPath = read.getOrPut(glyph) {
        val icon = iconOf(glyph)
        CardGlyphPath(Path().also { whole -> pathsOf(icon.root).forEach { whole.addPath(it.pathData.toPath().asAndroidPath()) } }, icon.viewportWidth)
    }

    private fun pathsOf(node: VectorNode): List<VectorPath> = when (node) {
        is VectorPath -> listOf(node)
        is VectorGroup -> node.flatMap(::pathsOf)
    }

    private fun iconOf(glyph: CardGlyph): ImageVector = when (glyph) {
        CardGlyph.POST -> MeeshyIcons.GridViewFilled
        CardGlyph.REEL -> MeeshyIcons.Movie
        CardGlyph.STORY -> MeeshyIcons.Slideshow
        CardGlyph.MOOD -> MeeshyIcons.EmojiFilled
        CardGlyph.COMMENT -> MeeshyIcons.ChatBubble
        CardGlyph.LIKES -> MeeshyIcons.HeartFilled
        CardGlyph.FAVORITES -> MeeshyIcons.BookmarkFilled
        CardGlyph.PLAY -> MeeshyIcons.Play
        CardGlyph.NOTE -> MeeshyIcons.MusicNote
    }
}
