package me.meeshy.ui.component.viewer

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.component.kit.MeeshyStatusCapsule
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleEdge
import me.meeshy.ui.component.kit.MeeshyStatusCapsuleKind
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut

/** La capsule qui dit le résultat d'une sortie, sous le menu ⋯ d'une visionneuse. */
public const val VIEWER_EXIT_NOTICE_TAG: String = "meeshy.viewer.exit.notice"

/** Le résultat d'une sortie (Enregistrer, Partager) d'une visionneuse plein écran, déjà traduit. */
@Immutable
public data class ViewerExitNotice(val message: String, val isFailure: Boolean = false)

/**
 * Le résultat d'une sortie, dit à côté du menu ⋯ qui l'a lancée : la capsule d'état du kit, qui porte sa région
 * vivante. Elle reste lisible pendant qu'elle s'en va.
 */
@Composable
internal fun ViewerExitNoticeCapsule(notice: ViewerExitNotice?, modifier: Modifier = Modifier) {
    val reduceMotion = LocalReduceMotion.current
    var held by remember { mutableStateOf(notice) }
    LaunchedEffect(notice) { if (notice != null) held = notice }
    AnimatedVisibility(
        visible = notice != null,
        modifier = modifier,
        enter = meeshyPopIn(reduceMotion),
        exit = meeshyPopOut(reduceMotion),
    ) {
        val shown = notice ?: held ?: return@AnimatedVisibility
        MeeshyStatusCapsule(
            message = shown.message,
            modifier = Modifier.testTag(VIEWER_EXIT_NOTICE_TAG),
            kind = if (shown.isFailure) MeeshyStatusCapsuleKind.Failure else MeeshyStatusCapsuleKind.Success,
            edge = MeeshyStatusCapsuleEdge.Top,
            tone = MeeshyGlassTone.Deep,
        )
    }
}
