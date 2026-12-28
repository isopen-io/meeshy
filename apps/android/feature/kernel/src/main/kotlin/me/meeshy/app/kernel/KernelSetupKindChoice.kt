package me.meeshy.app.kernel

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import me.meeshy.core.kernel.screen.KernelCodeChecklist
import me.meeshy.core.kernel.screen.KernelCodeKind
import me.meeshy.feature.kernel.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyGroupCard
import me.meeshy.ui.component.kit.MeeshyGroupCardSurface
import me.meeshy.ui.component.kit.MeeshyMeter
import me.meeshy.ui.component.kit.MeeshyMeterForm
import me.meeshy.ui.component.kit.MeeshyMeterKind
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

private const val KEY_MS = 330L
private const val FULL_MS = 2_800L
private val TIGHT_HEIGHT = 540.dp

/** N1a — quel genre de code : deux grandes cartes, un code d'exemple qui s'y tape, et ce que chacun vaut. */
@Composable
internal fun KernelSetupKindChoice(kind: KernelCodeKind, onChoose: (KernelCodeKind) -> Unit, onContinue: () -> Unit) {
    val typed = typedKeys()
    KernelSetupPage(
        heading = stringResource(R.string.kernel_setup_kind_title),
        sentence = stringResource(R.string.kernel_setup_kind_sentence),
        primary = KernelSetupAction(stringResource(R.string.kernel_setup_continue), onClick = onContinue),
    ) { height ->
        KernelCodeKind.entries.forEach { value ->
            KindCard(value, isChosen = value == kind, typed = typed, keyHeight = if (height < TIGHT_HEIGHT) 32.dp else 44.dp) { onChoose(value) }
        }
    }
}

/** Les touches déjà tapées de l'exemple, en boucle tant que l'écran se regarde ; animations réduites, il est plein. */
@Composable
private fun typedKeys(): Int {
    val longest = KernelCodeKind.ALPHANUMERIC.minimumLength
    val isPlaying = kernelScenePlays(isCurrent = true)
    var typed by remember { mutableIntStateOf(0) }
    LaunchedEffect(isPlaying) {
        if (!isPlaying) return@LaunchedEffect
        typed = 0
        while (true) {
            delay(if (typed == longest) FULL_MS else KEY_MS)
            typed = if (typed == longest) 0 else typed + 1
        }
    }
    return if (LocalReduceMotion.current) longest else typed
}

@Composable
private fun KindCard(kind: KernelCodeKind, isChosen: Boolean, typed: Int, keyHeight: Dp, onChoose: () -> Unit) {
    val alphanumeric = kind == KernelCodeKind.ALPHANUMERIC
    MeeshyGroupCard(
        surface = if (isChosen) MeeshyGroupCardSurface.Accent else MeeshyGroupCardSurface.Raised,
        isFeatured = isChosen,
        onPress = onChoose,
        modifier = Modifier.semantics { selected = isChosen },
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(MeeshySpacing.mdPlus), verticalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm)) {
                Text(
                    text = stringResource(if (alphanumeric) R.string.kernel_setup_kind_alphanumeric else R.string.kernel_setup_kind_digits),
                    fontSize = MeeshyFontSize.headline,
                    fontWeight = FontWeight.Bold,
                    color = MeeshyTheme.tokens.textPrimary,
                    modifier = Modifier.weight(1f),
                )
                if (alphanumeric) MeeshyBadge(MeeshyBadgeContent.Label(stringResource(R.string.kernel_setup_recommended)), kind = MeeshyBadgeKind.Accent)
                Icon(
                    if (isChosen) MeeshyIcons.CheckCircleFilled else MeeshyIcons.RadioUnchecked,
                    contentDescription = null,
                    tint = if (isChosen) MeeshyPalette.Indigo500 else MeeshyTheme.tokens.textMuted,
                )
            }
            KindLine(stringResource(if (alphanumeric) R.string.kernel_setup_kind_alphanumeric_detail else R.string.kernel_setup_kind_digits_detail))
            CodePreview(kind.sample, typed, keyHeight)
            if (alphanumeric) KindLine(stringResource(R.string.kernel_setup_rule_length), modifier = Modifier.fillMaxWidth(), align = TextAlign.Center)
            KernelStrengthMeter(kind.sampleStrength, isOk = alphanumeric)
        }
    }
}

@Composable
private fun KindLine(text: String, modifier: Modifier = Modifier, align: TextAlign? = null) {
    Text(text = text, fontSize = MeeshyFontSize.label, color = MeeshyTheme.tokens.textSecondary, textAlign = align, modifier = modifier)
}

/** La force d'un code, sur quatre crans et en un mot. */
@Composable
internal fun KernelStrengthMeter(strength: Int, isOk: Boolean, modifier: Modifier = Modifier) {
    val word = stringResource(
        when (strength) {
            4 -> R.string.kernel_setup_strength_great
            3 -> R.string.kernel_setup_strength_good
            2 -> R.string.kernel_setup_strength_fair
            else -> R.string.kernel_setup_strength_weak
        },
    )
    val title = stringResource(R.string.kernel_setup_strength)
    MeeshyMeter(
        value = strength.toDouble(),
        total = KernelCodeChecklist.STRONGEST.toDouble(),
        label = title,
        modifier = modifier,
        form = MeeshyMeterForm.Stepped(KernelCodeChecklist.STRONGEST),
        kind = if (isOk) MeeshyMeterKind.Ok else MeeshyMeterKind.Warn,
        spokenValue = word,
        title = title,
        valueText = word,
    )
}

/** Un code d'EXEMPLE, jamais celui de la personne. Il se lit de gauche à droite partout, et un lecteur d'écran le passe. */
@Composable
private fun CodePreview(sample: String, typed: Int, keyHeight: Dp) {
    val density = LocalDensity.current
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr, LocalDensity provides Density(density.density, 1f)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xsPlus, Alignment.CenterHorizontally),
            modifier = Modifier.fillMaxWidth().clearAndSetSemantics {},
        ) {
            sample.forEachIndexed { index, character ->
                PreviewKey(character, isTyped = index < typed, isNext = index == typed, modifier = Modifier.weight(1f, fill = false).height(keyHeight))
            }
        }
    }
}

@Composable
private fun PreviewKey(character: Char, isTyped: Boolean, isNext: Boolean, modifier: Modifier) {
    val reduce = LocalReduceMotion.current
    val shape = RoundedCornerShape(MeeshyRadius.smPlus)
    val fill by animateColorAsState(
        targetValue = if (isTyped) MeeshyPalette.Indigo500 else MeeshyTheme.tokens.textMuted.copy(alpha = 0.14f),
        animationSpec = meeshySpec(reduce, MeeshyMotion.springFast()),
        label = "kernel-preview-fill",
    )
    val shown by animateFloatAsState(if (isTyped) 1f else 0f, meeshySpec(reduce, MeeshyMotion.springFast()), label = "kernel-preview-key")
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .widthIn(max = 48.dp)
            .fillMaxWidth()
            .background(fill, shape)
            .border(2.dp, if (isNext) MeeshyPalette.Indigo500 else Color.Transparent, shape),
    ) {
        Text(
            text = character.uppercase(),
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            color = Color.White,
            modifier = Modifier.graphicsLayer {
                alpha = shown
                scaleX = 0.4f + 0.6f * shown
                scaleY = 0.4f + 0.6f * shown
            },
        )
    }
}
