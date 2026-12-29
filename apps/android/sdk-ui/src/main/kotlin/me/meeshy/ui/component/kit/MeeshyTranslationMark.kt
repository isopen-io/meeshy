package me.meeshy.ui.component.kit

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.accessibility.decorative
import me.meeshy.ui.accessibility.meeshyTapTarget
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyAdaptiveColors
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshyTheme

@Composable
internal fun rememberTranslationMarkWords(): MeeshyTranslationMarkWords {
    val resources = LocalContext.current.resources
    val configuration = LocalConfiguration.current
    return remember(resources, configuration) {
        MeeshyTranslationMarkWords(
            translated = resources.getString(R.string.kit_translation_mark_translated),
            translatedFrom = { resources.getString(R.string.kit_translation_mark_translated_from, it) },
            original = resources.getString(R.string.kit_translation_mark_original),
            originalFrom = { resources.getString(R.string.kit_translation_mark_original_from, it) },
            showTranslation = resources.getString(R.string.kit_translation_mark_show_translation),
            showOriginal = resources.getString(R.string.kit_translation_mark_show_original),
            valueOriginal = resources.getString(R.string.kit_translation_mark_value_original),
            valueTranslated = resources.getString(R.string.kit_translation_mark_value_translated),
            seeIn = { resources.getString(R.string.kit_translation_mark_see_in, it) },
            pending = resources.getString(R.string.kit_translation_mark_pending),
            transcribing = resources.getString(R.string.kit_translation_mark_transcribing),
            voicing = resources.getString(R.string.kit_translation_mark_voicing),
            waiting = resources.getString(R.string.kit_translation_mark_waiting),
            retry = resources.getString(R.string.kit_translation_mark_retry),
            unavailableIn = { resources.getString(R.string.kit_translation_mark_unavailable_in, it) },
            listenIn = { resources.getString(R.string.kit_translation_mark_listen_in, it) },
            listenOriginal = resources.getString(R.string.kit_translation_mark_listen_original),
        )
    }
}

/**
 * **La marque qui annonce la langue servie** (K51) : un glyphe, une mention (« Traduit de l'italien ») et, si l'hôte la
 * donne, une bascule vers l'original. Trois densités — le glyphe seul devant un aperçu, la ligne sous un texte, la légende
 * sur un média — et trois modes : traduction servie, original servi, annonce d'avant l'envoi.
 *
 * Elle ANNONCE ce que l'hôte rend et ne résout rien : l'hôte remet [isShowingOriginal] et le nom de langue, déjà accordé
 * (« l'italien »). Sous 320 dp le point s'en va et la bascule passe sous la mention ; la bascule garde une cible de 44 dp,
 * et le changement de mention se fond en 200 ms (rien sous mouvement réduit).
 * [status] dit ce qui arrive à la version promise (#26426) : un anneau (K09) pendant qu'elle court, un signe et une encre par
 * état. En cours et en attente du réseau un toucher ne fait rien ; l'appui long ouvre toujours la feuille.
 * [statusInk] : l'encre des états sur une couleur ou un média, où ni l'encre du texte ni celle d'un échec ne se lisent.
 * En [MeeshyTranslationMarkDensity.Action] elle se réduit au glyphe et à son verbe. [verb] : le verbe dit par l'hôte
 * (« Voir en français »). [flag] : le drapeau, déjà résolu, de la langue que le toucher donne ; il se montre à la place du
 * verbe, qui reste dit (#26779). [onExplore] : l'appui long ouvre la feuille des langues.
 * Jumeau iOS : `MeeshyTranslationMark`.
 */
@Composable
@OptIn(ExperimentalFoundationApi::class)
@Suppress("LongParameterList", "LongMethod")
public fun MeeshyTranslationMark(
    modifier: Modifier = Modifier,
    density: MeeshyTranslationMarkDensity = MeeshyTranslationMarkDensity.Line,
    mode: MeeshyTranslationMarkMode? = null,
    isShowingOriginal: Boolean = false,
    languageName: String? = null,
    tint: Color? = null,
    status: MeeshyTranslationMarkStatus = MeeshyTranslationMarkStatus.Ready,
    statusInk: Color? = null,
    onToggle: (() -> Unit)? = null,
    verb: String? = null,
    onExplore: (() -> Unit)? = null,
    flag: String? = null,
) {
    val reduce = LocalReduceMotion.current
    val resolvedMode = MeeshyTranslationMarkRecipe.resolveMode(mode, isShowingOriginal)
    val words = rememberTranslationMarkWords()
    val accent = tint ?: MeeshyPalette.Indigo500
    val tokens = MeeshyTheme.tokens
    val failure = MeeshyAdaptiveColors.errorInk(MeeshyTheme.isDark)
    val inkOf: (MeeshyTranslationMarkInk) -> Color = { ink ->
        when (ink) {
            MeeshyTranslationMarkInk.Accent -> accent
            MeeshyTranslationMarkInk.Muted -> statusInk?.takeIf { status != MeeshyTranslationMarkStatus.Ready } ?: tokens.textMuted
            MeeshyTranslationMarkInk.Full -> statusInk ?: tokens.textPrimary
            MeeshyTranslationMarkInk.Failure -> statusInk ?: failure
        }
    }
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val exploreLabel = stringResource(R.string.kit_translation_mark_explore)
    val gesture: (MeeshyTranslationMarkValues) -> Modifier = { values ->
        Modifier.combinedClickable(
            interactionSource = interaction,
            indication = null,
            role = Role.Button,
            onLongClickLabel = exploreLabel.takeIf { onExplore != null },
            onLongClick = onExplore,
            onClick = { if (values.acceptsToggle) onToggle?.invoke() },
        )
    }
    if (density == MeeshyTranslationMarkDensity.Action) {
        val values = MeeshyTranslationMarkRecipe.resolve(density, resolvedMode, onToggle != null, pressed, status, 0f, reduce)
        MarkAction(verb ?: words.toggle(resolvedMode), flag, values, inkOf, modifier.then(gesture(values)))
        return
    }
    BoxWithConstraints(modifier = modifier) {
        val values = MeeshyTranslationMarkRecipe.resolve(density, resolvedMode, onToggle != null, pressed, status, maxWidth.value, reduce)
        val mention = words.mention(resolvedMode, languageName)
        val glyph: @Composable () -> Unit = {
            MarkSign(values.glyph, values.glyphSizeDp.dp, values.ringFraction, inkOf(values.glyphInk), label = mention.takeUnless { values.showsMention })
        }
        val mentionText: @Composable () -> Unit = {
            Crossfade(targetState = mention, animationSpec = tween(values.crossfadeMillis), label = "translation-mark-mention") {
                Text(it, color = tokens.textSecondary, fontSize = values.textSizeSp.sp, fontWeight = FontWeight(values.mentionWeight))
            }
        }
        val toggle: @Composable () -> Unit = {
            val said = verb ?: words.toggle(resolvedMode)
            val state = words.toggleValue(resolvedMode)
            Text(
                said,
                color = inkOf(values.toggleInk),
                fontSize = values.textSizeSp.sp,
                fontWeight = FontWeight(values.toggleWeight),
                modifier = Modifier
                    .meeshyTapTarget(values.tapTargetDp.dp)
                    .graphicsLayer { scaleX = values.toggleScale; scaleY = values.toggleScale }
                    .alpha(values.toggleInkOpacity)
                    .semantics { contentDescription = said; stateDescription = state; role = Role.Button }
                    .then(gesture(values)),
            )
        }
        val line: @Composable () -> Unit = {
            Row(horizontalArrangement = Arrangement.spacedBy(values.separatorSpacingDp.dp), verticalAlignment = Alignment.CenterVertically) {
                glyph()
                if (values.showsMention) mentionText()
                if (values.showsSeparator) Text("·", color = tokens.textMuted, fontSize = values.textSizeSp.sp, modifier = Modifier.decorative())
                if (values.showsToggle && !values.wrapsToggle) toggle()
            }
        }
        if (values.wrapsToggle) {
            Column { line(); toggle() }
        } else {
            line()
        }
    }
}

/** La hauteur dessinée d'une marque qui agit : ce qu'un hôte lui réserve sur une scène. */
public val TRANSLATION_ACTION_HEIGHT: Dp = 22.dp

/**
 * Aux tailles de texte d'accessibilité (#26430, loi 8), la marque prend sa propre ligne et peut en tenir deux : à côté de
 * l'heure et des réactions, « Traduction de la voix… » se couperait. Ailleurs, elle tient sur une ligne.
 */
public object TranslationActionLineRule {
    private const val OWN_LINE_FONT_SCALE: Float = 1.5f

    public fun takesOwnLine(fontScale: Float): Boolean = fontScale >= OWN_LINE_FONT_SCALE

    public fun maxLines(fontScale: Float): Int = if (takesOwnLine(fontScale)) 2 else 1

    /** Ce qu'une scène réserve à la marque : une ligne, qui grandit avec le texte. */
    public fun reservedHeight(fontScale: Float): Dp = if (takesOwnLine(fontScale)) TRANSLATION_ACTION_HEIGHT * fontScale else TRANSLATION_ACTION_HEIGHT
}

@Composable
internal fun translationTakesOwnLine(): Boolean = TranslationActionLineRule.takesOwnLine(LocalDensity.current.fontScale)

/** Le signe de l'état. L'anneau est décoratif : le verbe, à côté, dit déjà ce qui court. */
@Composable
private fun MarkSign(glyph: MeeshyTranslationMarkGlyph, size: Dp, ringFraction: Float?, ink: Color, label: String?) {
    val icon = when (glyph) {
        MeeshyTranslationMarkGlyph.Translate -> MeeshyIcons.Translate
        MeeshyTranslationMarkGlyph.Offline -> MeeshyIcons.WifiOff
        MeeshyTranslationMarkGlyph.Retry -> MeeshyIcons.Refresh
        MeeshyTranslationMarkGlyph.Blocked -> MeeshyIcons.Block
        MeeshyTranslationMarkGlyph.Ring -> null
    }
    if (icon == null) {
        MeeshyProgressRing(
            progress = ringFraction, label = label, diameter = size,
            tint = MeeshyProgressRingTint.Solid(ink), showsPercent = false,
        )
    } else {
        Icon(icon, contentDescription = label, tint = ink, modifier = Modifier.size(size))
    }
}

/**
 * Une seule cible, glyphe compris. Compose étend d'elle-même la zone touchée au-delà du dessin : la rangée ne grandit pas.
 * Avec un [flag], la phrase n'est plus écrite, et la cible la dit.
 */
@Composable
private fun MarkAction(
    verb: String,
    flag: String?,
    values: MeeshyTranslationMarkValues,
    inkOf: (MeeshyTranslationMarkInk) -> Color,
    gesture: Modifier,
) {
    Row(
        Modifier
            .then(gesture)
            .then(if (flag == null) Modifier else Modifier.semantics { contentDescription = verb })
            .heightIn(min = TRANSLATION_ACTION_HEIGHT)
            .graphicsLayer { scaleX = values.toggleScale; scaleY = values.toggleScale }
            .alpha(values.toggleInkOpacity),
        horizontalArrangement = Arrangement.spacedBy(if (flag == null) 4.dp else 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (flag == null) {
            MarkSign(values.glyph, values.glyphSizeDp.dp, values.ringFraction, inkOf(values.glyphInk), label = null)
            Text(
                verb,
                color = inkOf(values.toggleInk),
                fontSize = values.textSizeSp.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = TranslationActionLineRule.maxLines(LocalDensity.current.fontScale),
                overflow = TextOverflow.Ellipsis,
            )
        } else {
            Text(
                flag,
                color = inkOf(values.toggleInk),
                fontSize = MeeshyTranslationMarkRecipe.FLAG_SIZE_SP.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                modifier = Modifier.decorative(),
            )
            values.flagSign?.let { sign ->
                MarkSign(sign, MeeshyTranslationMarkRecipe.FLAG_SIGN_SIZE_DP.dp, values.ringFraction, inkOf(values.glyphInk), label = null)
            }
        }
    }
}
