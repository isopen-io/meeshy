package me.meeshy.ui.component.people

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.friend.AlphabetIndex
import me.meeshy.ui.R
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.theme.MeeshyControlSize
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import kotlin.math.roundToInt

/** Étiquette de test du rail alphabétique : l'élément ajustable unique que TalkBack lit. */
public const val AlphabetIndexRailTestTag: String = "alphabet-index-rail"

/**
 * LE RAIL ALPHABÉTIQUE (vue Amis v2, C1–C5) — iso `AlphabetIndexRail` (iOS). A…Z puis « # », posé à droite d'une
 * liste qui défile, visible pendant le défilement. Une lettre sans entrée est plus pâle mais se touche : elle mène à la
 * suivante qui en a ([AlphabetIndex.target]). Glisser le doigt suit les lettres : une bulle ronde dit la lettre où la
 * liste se trouve, une haptique légère marque chaque changement.
 *
 * TalkBack n'y voit qu'UN élément ajustable, « Index alphabétique » : balayer vers le haut ou le bas passe à la lettre
 * remplie voisine, et la lettre se dit. La cible fait 48 dp de large. Comme l'index du système, le rail garde sa
 * taille aux grandes tailles de police (ses 27 lettres doivent tenir dans la hauteur de la liste) ; la bulle agrandit
 * la lettre sous le doigt. Rien ne s'y anime : la bulle paraît et s'efface.
 *
 * [filled] : les lettres qui ont des entrées, dans l'ordre du rail. [onSelect] reçoit toujours une lettre remplie.
 */
@Composable
public fun AlphabetIndexRail(
    filled: List<String>,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val haptics = rememberMeeshyHaptics()
    val select by rememberUpdatedState(onSelect)
    val present by rememberUpdatedState(filled)
    var touched by remember { mutableStateOf<String?>(null) }
    var current by remember { mutableStateOf<String?>(null) }
    var height by remember { mutableFloatStateOf(0f) }
    val label = stringResource(R.string.alphabet_index_label)
    val spokenCurrent = current?.let { alphabetLetterSpoken(it) }.orEmpty()
    val currentIndex = current?.let { filled.indexOf(it) }?.takeIf { it >= 0 } ?: 0
    val isDark = MeeshyTheme.isDark
    val density = LocalDensity.current
    // Taille figée, quelle que soit la police du système : `Dp.toSp()` divise par l'échelle que le rendu remultiplie.
    val letterStyle = remember(density) { TextStyle(fontSize = with(density) { RAIL_LETTER_SIZE.toSp() }) }
    val bubbleStyle = remember(density) { TextStyle(fontSize = with(density) { BUBBLE_LETTER_SIZE.toSp() }) }

    fun reach(letter: String?) {
        if (letter == null || letter == current) return
        current = letter
        select(letter)
    }

    Box(
        modifier = modifier
            .width(MeeshyControlSize.minTouchTarget)
            .heightIn(max = RAIL_LETTER_SLOT * AlphabetIndex.LETTERS.size)
            .fillMaxHeight()
            .padding(vertical = MeeshySpacing.xs)
            .testTag(AlphabetIndexRailTestTag)
            .clearAndSetSemantics {
                contentDescription = label
                if (spokenCurrent.isNotEmpty()) stateDescription = spokenCurrent
                progressBarRangeInfo = ProgressBarRangeInfo(
                    current = currentIndex.toFloat(),
                    range = 0f..(filled.size - 1).coerceAtLeast(0).toFloat(),
                    steps = (filled.size - 2).coerceAtLeast(0),
                )
                setProgress { value ->
                    val offset = when {
                        current == null -> if (value >= currentIndex) 1 else -1
                        value > currentIndex -> 1
                        value < currentIndex -> -1
                        else -> 0
                    }
                    if (offset != 0) reach(AlphabetIndex.step(current, offset, filled))
                    offset != 0
                }
            },
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight()
                .onSizeChanged { height = it.height.toFloat() }
                .pointerInput(Unit) {
                    awaitEachGesture {
                        val down = awaitFirstDown(requireUnconsumed = false)
                        down.consume()
                        var y = down.position.y
                        // Chaque geste repart de zéro : retoucher la lettre courante y ramène la liste, même après
                        // un défilement à la main ; pendant le glissé, seul un changement de lettre défile et vibre.
                        var reached: String? = null
                        while (true) {
                            val letter = AlphabetIndex.letterAt(y, height)
                            touched = letter
                            val target = AlphabetIndex.target(letter, present)
                            if (target != null && target != reached) {
                                haptics.light()
                                reached = target
                                current = target
                                select(target)
                            }
                            val event = awaitPointerEvent()
                            val change = event.changes.firstOrNull { it.id == down.id } ?: break
                            if (!change.pressed) break
                            change.consume()
                            y = change.position.y
                        }
                        touched = null
                    }
                },
        ) {
            AlphabetIndex.LETTERS.forEach { letter ->
                Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    Text(
                        text = letter,
                        style = letterStyle,
                        fontWeight = FontWeight.Bold,
                        color = railTint(letter in filled, isDark),
                        maxLines = 1,
                    )
                }
            }
        }
        val shown = current
        val finger = touched
        if (finger != null && shown != null) {
            Box(
                modifier = Modifier
                    .offset {
                        val railWidth = MeeshyControlSize.minTouchTarget.toPx()
                        val side = BUBBLE_SIDE.toPx()
                        IntOffset(
                            x = -((railWidth + side) / 2f + MeeshySpacing.sm.toPx()).roundToInt(),
                            y = (AlphabetIndex.centerOf(finger, height) - side / 2f).roundToInt(),
                        )
                    }
                    .requiredSize(BUBBLE_SIDE)
                    .background(MeeshyPalette.Indigo500, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text(text = shown, style = bubbleStyle, fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1)
            }
        }
    }
}

/**
 * L'EN-TÊTE D'UNE LETTRE dans une liste rangée par lettre — iso `AlphabetLetterHeader` (iOS) : la lettre seule, en
 * indigo, en-tête pour TalkBack, qui dit « Autres » pour « # ».
 */
@Composable
public fun AlphabetLetterHeader(letter: String, modifier: Modifier = Modifier) {
    val spoken = alphabetLetterSpoken(letter)
    Text(
        text = letter,
        fontSize = MeeshyFontSize.footnote,
        fontWeight = FontWeight.Bold,
        color = if (MeeshyTheme.isDark) MeeshyPalette.Indigo300 else MeeshyPalette.Indigo600,
        modifier = modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.xl, end = MeeshySpacing.xl, top = MeeshySpacing.sm, bottom = MeeshySpacing.xxs)
            .semantics {
                heading()
                contentDescription = spoken
            },
    )
}

/** Ce que TalkBack dit d'une lettre : la lettre, ou « Autres » pour « # ». */
@Composable
public fun alphabetLetterSpoken(letter: String): String =
    if (letter == AlphabetIndex.OTHER) stringResource(R.string.alphabet_index_other) else letter

/** Une lettre remplie se lit pleinement ; une lettre vide, plus pâle, reste touchable. */
private fun railTint(isFilled: Boolean, isDark: Boolean): Color = when {
    isFilled && isDark -> MeeshyPalette.Indigo300
    isFilled -> MeeshyPalette.Indigo600
    isDark -> MeeshyPalette.Indigo700
    else -> MeeshyPalette.Indigo300
}

/** La place que la liste laisse au rail, à droite : ses lignes gardent leur propre marge sous lui. */
public val AlphabetIndexRailListInset: Dp = MeeshyControlSize.minTouchTarget - MeeshySpacing.lg

private val RAIL_LETTER_SIZE = 11.dp
private val RAIL_LETTER_SLOT = 16.dp
private val BUBBLE_SIDE = 56.dp
private val BUBBLE_LETTER_SIZE = 28.dp
