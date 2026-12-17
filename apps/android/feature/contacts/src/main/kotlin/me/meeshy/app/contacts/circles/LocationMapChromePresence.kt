package me.meeshy.app.contacts.circles

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.clearAndSetSemantics
import me.meeshy.sdk.model.relation.UnifiedMapChromeLaw
import me.meeshy.sdk.model.relation.UnifiedMapChromePart
import me.meeshy.sdk.model.relation.UnifiedMapChromePresence
import me.meeshy.sdk.model.relation.UnifiedMapSituation
import me.meeshy.ui.accessibility.LocalReduceMotion

/**
 * Ce que le chrome lit pour décider de chaque pièce : la situation, et si le doigt déplace la carte. [isMoving] est une
 * LECTURE : seule la pièce qui l'appelle se recompose au début et à la fin du geste, jamais l'écran.
 */
@Stable
internal class UnifiedMapChromeScene(val situation: UnifiedMapSituation, val isMoving: () -> Boolean) {
    fun presence(part: UnifiedMapChromePart): UnifiedMapChromePresence = UnifiedMapChromeLaw.presence(part, situation, isMoving())

    companion object {
        val Rest = UnifiedMapChromeScene(UnifiedMapSituation.REST) { false }
    }
}

/**
 * UNE PIÈCE DU CHROME (#24074), iso `UnifiedMapChromePresenceModifier` (iOS) : absente, elle ne se monte pas ; estompée,
 * elle garde sa place (aucune remise en page), s'efface en 120 ms, ne prend plus le doigt et se tait ; montrée, elle revient
 * en 220 ms. L'opacité se joue dans la couche graphique : le contenu ne se recompose ni ne se remesure pendant le fondu.
 */
@Composable
internal fun MapChromePiece(part: UnifiedMapChromePart, scene: UnifiedMapChromeScene, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val presence = scene.presence(part)
    if (!presence.isMounted) return
    val reduceMotion = LocalReduceMotion.current
    val opacity = remember { Animatable(presence.opacity) }
    LaunchedEffect(presence, reduceMotion) {
        if (reduceMotion) opacity.snapTo(presence.opacity) else opacity.animateTo(presence.opacity, tween(UnifiedMapChromeLaw.fadeMillis(presence)))
    }
    Box(
        modifier
            .graphicsLayer { alpha = opacity.value }
            .then(if (presence.takesTouches) Modifier else Modifier.silenced()),
    ) { content() }
}

/** Une pièce estompée : ses enfants ne reçoivent plus le doigt, et TalkBack ne la lit plus. */
private fun Modifier.silenced(): Modifier = clearAndSetSemantics { }.pointerInput(Unit) {
    awaitPointerEventScope {
        while (true) {
            awaitPointerEvent(PointerEventPass.Initial).changes.forEach { it.consume() }
        }
    }
}
