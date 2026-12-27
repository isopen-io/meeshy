package me.meeshy.app.kernel

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import me.meeshy.core.kernel.service.KernelCategory
import me.meeshy.core.kernel.vault.KernelVaultDoor
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kernel.kernelServesKept
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette

private const val DOOR_MS = 350
private const val FADE_MS = 200
private const val DOOR_SWING_DEGREES = -108f
private const val SLOT_OFFSET = 0.19f
internal const val KERNEL_VAULT_CONVERSATIONS_TAG = "kernel-vault-conversations"

/**
 * Le coffre au-dessus du pavé (#26436), miroir de `KernelVaultDoorView` d'iOS : fermé tant que le code n'est pas
 * accepté, il s'ouvre au rythme de ce qui se déchiffre. Un refus le secoue. Animations réduites : l'état final, en fondu.
 */
@Composable
internal fun KernelVaultDoorView(door: KernelVaultDoor, side: Dp, rejection: Int, modifier: Modifier = Modifier) {
    val reduceMotion = LocalReduceMotion.current
    val shake = remember { Animatable(0f) }
    LaunchedEffect(rejection) {
        if (rejection == 0 || reduceMotion) return@LaunchedEffect
        listOf(12f, -10f, 6f, -3f, 0f).forEach { shake.animateTo(it, MeeshyMotion.springFast()) }
    }
    val spoken = doorLine(door)
    Box(
        modifier = modifier
            .offset { IntOffset(shake.value.dp.roundToPx(), 0) }
            .size(side)
            .clearAndSetSemantics {
                contentDescription = spoken
                if (door.isAccepted) liveRegion = LiveRegionMode.Polite
            },
    ) {
        if (reduceMotion) {
            Crossfade(door.isAccepted, animationSpec = tween(FADE_MS), label = "kernel-vault") { KernelVaultArt(side) { if (it) 1f else 0f } }
        } else {
            val openness by animateFloatAsState(door.openness, tween(DOOR_MS, easing = LinearOutSlowInEasing), label = "kernel-vault")
            KernelVaultArt(side) { openness }
        }
    }
}

@Composable
private fun doorLine(door: KernelVaultDoor): String = stringResource(
    when (door) {
        KernelVaultDoor.Closed -> R.string.kernel_vault_a11y_closed
        KernelVaultDoor.Checking -> R.string.kernel_vault_a11y_checking
        KernelVaultDoor.Ajar, is KernelVaultDoor.Opening -> R.string.kernel_vault_a11y_opening
    },
)

/** Quatre cases derrière une porte qui pivote. [openness] se lit au dessin : la porte bouge sans rien recomposer. [icon] : ce que dit la porte ; [filled] : les cases occupées. */
@Composable
internal fun KernelVaultArt(side: Dp, icon: ImageVector = MeeshyIcons.LockFilled, filled: Int = KernelCategory.entries.size, openness: () -> Float) {
    val corner = RoundedCornerShape(side * 0.26f)
    val edge = MeeshyPalette.Indigo300.copy(alpha = 0.55f)
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(side)
            .background(Brush.verticalGradient(listOf(MeeshyPalette.Indigo800, MeeshyPalette.Indigo950)), corner)
            .border(side * 0.014f, edge, corner),
    ) {
        KernelCategory.entries.forEachIndexed { index, category -> Slot(category, index, side, isFilled = index < filled) }
        if (filled >= KernelCategory.entries.size && kernelServesKept()) Conversations(side)
    }
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(side)
            .graphicsLayer {
                rotationY = DOOR_SWING_DEGREES * openness()
                transformOrigin = TransformOrigin(0f, 0.5f)
                cameraDistance = 12f
            }
            .background(
                Brush.linearGradient(listOf(MeeshyPalette.Indigo400.copy(alpha = 0.86f), MeeshyPalette.Indigo700.copy(alpha = 0.9f))),
                corner,
            )
            .border(side * 0.014f, edge, corner),
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .size(side * 0.4f)
                .graphicsLayer { alpha = 1f - (openness() * 1.6f).coerceAtMost(1f) }
                .background(Color.White, CircleShape),
        ) {
            Icon(icon, contentDescription = null, tint = MeeshyPalette.Indigo600, modifier = Modifier.size(side * 0.2f))
        }
    }
}

@Composable
private fun Slot(category: KernelCategory, index: Int, side: Dp, isFilled: Boolean) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .offset(x = side * kernelSlotX(index), y = side * kernelSlotY(index))
            .size(side * 0.32f)
            .background(if (isFilled) categoryTint(category) else Color.White.copy(alpha = 0.08f), RoundedCornerShape(side * 0.09f)),
    ) {
        if (isFilled) Icon(categoryIcon(category), contentDescription = null, tint = Color.White, modifier = Modifier.size(side * 0.16f))
    }
}

/** Au croisement des quatre dossiers (#26081) : un message y range son texte, ses pièces vont dans les leurs. */
@Composable
private fun Conversations(side: Dp) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .testTag(KERNEL_VAULT_CONVERSATIONS_TAG)
            .size(side * 0.27f)
            .background(MeeshyPalette.TileSaffron, CircleShape)
            .border(side * 0.02f, MeeshyPalette.Indigo950, CircleShape),
    ) {
        Icon(MeeshyIcons.ChatBubble, contentDescription = null, tint = Color.White, modifier = Modifier.size(side * 0.13f))
    }
}

/** La place d'une case, en part du côté du coffre. */
internal fun kernelSlotX(index: Int): Float = if (index % 2 == 0) -SLOT_OFFSET else SLOT_OFFSET

internal fun kernelSlotY(index: Int): Float = if (index < 2) -SLOT_OFFSET else SLOT_OFFSET

internal fun categoryTint(category: KernelCategory): Color = when (category) {
    KernelCategory.IMAGE -> MeeshyPalette.TileAmethyst
    KernelCategory.VIDEO -> MeeshyPalette.TileRose
    KernelCategory.DOCUMENT -> MeeshyPalette.TileBlue
    KernelCategory.AUDIO -> MeeshyPalette.TileEmerald
}
