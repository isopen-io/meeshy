package me.meeshy.app.kernel

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonWidth
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

internal val KERNEL_READING_WIDTH = 520.dp
internal val KERNEL_VISUAL_FLOOR = 440.dp
private const val LARGE_TEXT = 1.5f

/** Un texte agrandi prend la place des dessins : ils s'effacent, ou se tassent. */
@Composable
internal fun isLargeKernelText(): Boolean = LocalDensity.current.fontScale >= LARGE_TEXT

/** La décision du bas d'un écran de l'assistant. [disabledReason] s'écrit sous un bouton éteint ; [enabled] l'éteint sans un mot. */
internal class KernelSetupAction(
    val title: String,
    val enabled: Boolean = true,
    val isPending: Boolean = false,
    val disabledReason: String? = null,
    val onClick: () -> Unit,
)

/**
 * La grammaire de chaque écran de l'assistant, miroir de `KernelSetupPage` d'iOS : un dessin qui s'efface quand la place
 * manque, un titre, une phrase, le contenu qui défile, et la décision en bas, toujours sous le pouce.
 */
@Composable
internal fun KernelSetupPage(
    heading: String,
    sentence: String,
    modifier: Modifier = Modifier,
    primary: KernelSetupAction? = null,
    secondary: KernelSetupAction? = null,
    visualShare: Float = 0.19f,
    visualFloor: Dp = KERNEL_VISUAL_FLOOR,
    visual: (@Composable (height: Dp) -> Unit)? = null,
    content: @Composable ColumnScope.(height: Dp) -> Unit = {},
) {
    val largeText = isLargeKernelText()
    Column(modifier = modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
        BoxWithConstraints(modifier = Modifier.weight(1f).fillMaxWidth()) {
            val height = maxHeight
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(MeeshySpacing.lg, Alignment.CenterVertically),
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .widthIn(max = KERNEL_READING_WIDTH)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .heightIn(min = height)
                    .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.sm),
            ) {
                if (visual != null && height >= visualFloor && !largeText) {
                    Box(modifier = Modifier.clearAndSetSemantics {}) { visual((height * visualShare).coerceIn(96.dp, 200.dp)) }
                }
                KernelSetupTitles(heading, sentence)
                content(height)
            }
        }
        Column(modifier = Modifier.fillMaxWidth().padding(start = MeeshySpacing.lg, end = MeeshySpacing.lg, bottom = MeeshySpacing.md)) {
            primary?.let { SetupButton(it, MeeshyButtonKind.Primary) }
            secondary?.let { SetupButton(it, MeeshyButtonKind.Text) }
        }
    }
}

@Composable
private fun SetupButton(action: KernelSetupAction, kind: MeeshyButtonKind) {
    MeeshyButton(
        title = action.title,
        onClick = action.onClick,
        kind = kind,
        width = MeeshyButtonWidth.Fill,
        isPending = action.isPending,
        enabled = action.enabled && action.disabledReason == null,
        disabledReason = action.disabledReason,
    )
}

@Composable
private fun KernelSetupTitles(heading: String, sentence: String) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = heading,
            fontSize = MeeshyFontSize.display,
            lineHeight = MeeshyFontSize.display * 1.2f,
            fontWeight = FontWeight.Bold,
            color = MeeshyTheme.tokens.textPrimary,
            textAlign = TextAlign.Center,
            modifier = Modifier.semantics { heading() },
        )
        Text(text = sentence, fontSize = MeeshyFontSize.callout, color = MeeshyTheme.tokens.textSecondary, textAlign = TextAlign.Center)
    }
}

/** Le coffre de l'assistant : fermé ou ouvert, avec ce que l'écran dit sur sa porte. */
@Composable
internal fun KernelVaultVisual(height: Dp, isClosed: Boolean = true, icon: ImageVector = MeeshyIcons.LockFilled) {
    val openness by animateFloatAsState(
        targetValue = if (isClosed) 0f else 1f,
        animationSpec = meeshySpec(LocalReduceMotion.current, MeeshyMotion.springDefault()),
        label = "kernel-setup-vault",
    )
    val side = height * (if (isClosed) 1f else 0.76f)
    Box(contentAlignment = Alignment.Center, modifier = Modifier.heightIn(min = height)) {
        Box(modifier = Modifier.offset(x = if (isClosed) 0.dp else side * 0.24f)) { KernelVaultArt(side, icon) { openness } }
    }
}
