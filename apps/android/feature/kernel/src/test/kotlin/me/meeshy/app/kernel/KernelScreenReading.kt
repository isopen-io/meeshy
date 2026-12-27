package me.meeshy.app.kernel

import android.view.View
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import me.meeshy.testsupport.hardwareShot

/**
 * L'ordre où un lecteur d'écran parcourt [root] : chaque groupe se lit d'un bloc ; dans un groupe, le plus petit indice
 * d'abord, puis de haut en bas. Un indice posé hors d'un groupe ne vaut que pour son propre élément, comme dans Compose.
 */
internal fun readingOrder(root: SemanticsNode): List<String> = root.children.flatMap(::stops)
    .sortedWith(compareBy({ it.config.getOrNull(SemanticsProperties.TraversalIndex) ?: 0f }, { it.boundsInRoot.top }))
    .flatMap { stop -> if (stop.isGroup) listOfNotNull(stop.said) + readingOrder(stop) else listOfNotNull(stop.said) }

private val SemanticsNode.isGroup: Boolean get() = config.getOrNull(SemanticsProperties.IsTraversalGroup) == true

private val SemanticsNode.said: String?
    get() = (config.getOrNull(SemanticsProperties.ContentDescription) ?: config.getOrNull(SemanticsProperties.Text)?.map { it.text })
        ?.joinToString(" ")?.takeIf { it.isNotBlank() }

private fun stops(node: SemanticsNode): List<SemanticsNode> = if (node.isGroup) listOf(node) else listOf(node) + node.children.flatMap(::stops)

/** Ce qui se voit dans [area] : le fond, sa couleur la plus répandue, et l'encre, celle qui tranche le plus dessus. */
internal class KernelInk(pixels: List<Color>) {
    private val paper: Color = pixels.groupingBy { it }.eachCount().maxBy { it.value }.key
    val isDark: Boolean = paper.luminance() < 0.1f
    val contrast: Float = pixels.toSet().maxOf { ink ->
        val (light, dark) = listOf(paper.luminance(), ink.luminance()).sortedDescending()
        (light + 0.05f) / (dark + 0.05f)
    }
}

internal fun ComposeContentTestRule.ink(view: View, area: Rect): KernelInk {
    waitForIdle()
    val shot = runOnUiThread { hardwareShot(view) }
    return KernelInk((area.top.toInt() until area.bottom.toInt()).flatMap { y -> (area.left.toInt() until area.right.toInt()).map { x -> Color(shot.getPixel(x, y)) } })
}
