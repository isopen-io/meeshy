package me.meeshy.ui.component.audio

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import java.text.NumberFormat
import me.meeshy.sdk.model.waveform.AudioRingPercentPlacement
import me.meeshy.sdk.model.waveform.AudioRingHost
import me.meeshy.sdk.model.chrome.TopChromeBarMotion
import me.meeshy.sdk.model.chrome.TopChromeTint
import me.meeshy.sdk.model.playback.MiniPlayerVisibility
import me.meeshy.sdk.model.waveform.AudioProgressRing
import me.meeshy.ui.R
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.chrome.topChromeBarSpring
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyContentTransform
import me.meeshy.ui.motion.meeshyPopIn
import me.meeshy.ui.motion.meeshyPopOut
import me.meeshy.ui.motion.meeshyReducedFadeIn
import me.meeshy.ui.motion.meeshyReducedFadeOut
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.component.avatar.avatarCutout

/**
 * Ce que la barre dit du vocal qui joue : la personne qui l'a envoye, la conversation, et la couleur de son
 * visage sans photo. La couleur est passee par l'appelant (`DynamicColorGenerator.colorForName`), jamais codee ici.
 */
@Immutable
public data class MiniAudioPlayerBarModel(
    val senderName: String,
    val senderAvatarUrl: String?,
    val conversationName: String,
    val avatarColor: Color,
)

private val BarTouchTarget: Dp = 48.dp
private val AvatarSize: Dp = 36.dp
private val SecondaryTargetWidth: Dp = 36.dp
private val SecondaryGlyph: Dp = 18.dp
private const val AVATAR_RIM_ALPHA = 0.22f
private const val SECONDARY_ALPHA = 0.72f

/**
 * **Le mini-lecteur** (iOS `MiniAudioPlayerBar`) : un aplat indigo bord a bord, angles droits, qui POUSSE la
 * destination au lieu de la recouvrir (comme la pastille d'appel). Il garde le vocal a portee quand on quitte
 * sa conversation : visage de l'expediteur, conversation, lecture/pause cercle de sa progression, suivant, fermer.
 *
 * - [model] `null` ⇒ la barre n'est pas la : elle sort sous le ressort partage des barres du haut
 *   ([topChromeBarSpring]), par le haut de l'ecran quand elle est la [isLastBar].
 * - [progress] est une LAMBDA lue dans la couche de dessin : la barre ne se recompose pas a chaque tic du moteur.
 * - Le corps (visage, textes) est UN seul bouton pour TalkBack ; lecture/pause garde sa cible de 48 dp, cerclée de
 *   l'avancement ; suivant et fermer, secondaires, ont une cible de 36 dp de large sur 48 de haut, adjacentes.
 */
@Composable
public fun MiniAudioPlayerBar(
    model: MiniAudioPlayerBarModel?,
    isLastBar: Boolean,
    isPlaying: Boolean,
    progress: () -> Float,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    onClose: () -> Unit,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val reduceMotion = LocalReduceMotion.current
    val density = LocalDensity.current
    val insetTopDp = with(density) { WindowInsets.statusBars.getTop(this).toDp().value }
    val clearancePx = (TopChromeBarMotion.exit(isLastBar, reduceMotion, insetTopDp) as? TopChromeBarMotion.Exit.SlideUp)
        ?.let { with(density) { it.clearanceDp.dp.roundToPx() } }
    // La barre qui part garde ses derniers mots le temps de sa sortie : un modele nul ne la viderait pas.
    val lastModel = remember { arrayOf<MiniAudioPlayerBarModel?>(null) }
    if (model != null) lastModel[0] = model
    val shown = model ?: lastModel[0]
    AnimatedVisibility(
        visible = model != null,
        modifier = modifier.zIndex(TopChromeBarMotion.layer(isLastBar = isLastBar, isCall = false)),
        enter = if (clearancePx == null) {
            meeshyReducedFadeIn()
        } else {
            slideInVertically(topChromeBarSpring()) { -it } + expandVertically(topChromeBarSpring<IntSize>())
        },
        exit = if (clearancePx == null) {
            meeshyReducedFadeOut()
        } else {
            slideOutVertically(topChromeBarSpring()) { -(it + clearancePx) } + shrinkVertically(topChromeBarSpring<IntSize>())
        },
    ) {
        if (shown != null) {
            MiniAudioPlayerBarContent(
                model = shown,
                isLastBar = isLastBar,
                isPlaying = isPlaying,
                progress = progress,
                onTogglePlay = onTogglePlay,
                onNext = onNext,
                onClose = onClose,
                onOpen = onOpen,
            )
        }
    }
}

@Composable
private fun MiniAudioPlayerBarContent(
    model: MiniAudioPlayerBarModel,
    isLastBar: Boolean,
    isPlaying: Boolean,
    progress: () -> Float,
    onTogglePlay: () -> Unit,
    onNext: () -> Unit,
    onClose: () -> Unit,
    onOpen: () -> Unit,
) {
    val primary = MeeshyPalette.White
    val secondary = MeeshyPalette.White.copy(alpha = SECONDARY_ALPHA)
    Row(
        modifier = Modifier
            // L'encart de la barre d'etat est a la BANDE (une seule proprietaire) : la barre ne le peint pas.
            .then(if (isLastBar) Modifier.statusBarsPadding() else Modifier)
            .fillMaxWidth()
            .background(Color(TopChromeTint.AUDIO_ARGB))
            .padding(top = MeeshySpacing.xsPlus)
            .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.smPlus),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
    ) {
        MiniAudioPlayerBarBody(
            model = model,
            primary = primary,
            secondary = secondary,
            progress = progress,
            onOpen = onOpen,
            modifier = Modifier.weight(1f),
        )
        MiniPlayToggle(isPlaying = isPlaying, progress = progress, ink = primary, onTogglePlay = onTogglePlay, onOpen = onOpen)
        Row(verticalAlignment = Alignment.CenterVertically) {
            val mirror = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1f else 1f
            MiniSecondaryButton(
                icon = MeeshyIcons.FastForward,
                label = stringResource(R.string.mini_player_next),
                tint = secondary,
                onClick = onNext,
                iconModifier = Modifier.graphicsLayer { scaleX = mirror },
            )
            MiniSecondaryButton(
                icon = MeeshyIcons.Close,
                label = stringResource(R.string.mini_player_close),
                tint = secondary,
                onClick = onClose,
            )
        }
    }
}

/**
 * Lecture/pause, cerclé de l'avancement ([AudioProgressRing]) : l'arc est lu au dessin, le pourcentage se lit à midi et
 * son toucher ouvre la suite, comme le corps de la barre (qui porte déjà ce geste et cette valeur pour TalkBack).
 */
@Composable
private fun MiniPlayToggle(
    isPlaying: Boolean,
    progress: () -> Float,
    ink: Color,
    onTogglePlay: () -> Unit,
    onOpen: () -> Unit,
) {
    val reduceMotion = LocalReduceMotion.current
    val label = stringResource(if (isPlaying) R.string.mini_player_pause else R.string.mini_player_play)
    AudioProgressRingFrame(
        fraction = { progress().toDouble() },
        discDiameter = BarTouchTarget - (AudioProgressRing.OUTSET_DP * 2).dp,
        accent = ink,
        ink = ink,
        isLive = true,
        onFullscreen = onOpen,
        labelInk = Color(TopChromeTint.AUDIO_ARGB),
        isLabelAnnounced = false,
        percentPlacement = AudioRingPercentPlacement.of(AudioRingHost.MINI_PLAYER),
    ) {
        Box(
            modifier = Modifier
                .size(BarTouchTarget)
                .pressable()
                .clip(CircleShape)
                .clickable(role = Role.Button, onClick = onTogglePlay)
                .semantics { contentDescription = label },
            contentAlignment = Alignment.Center,
        ) {
            AnimatedContent(
                targetState = isPlaying,
                transitionSpec = { meeshyContentTransform(reduceMotion, meeshyPopIn(reduceMotion) togetherWith meeshyPopOut(reduceMotion)) },
                contentAlignment = Alignment.Center,
                label = "miniPlayerPlayPause",
            ) { playing ->
                Icon(imageVector = if (playing) MeeshyIcons.Pause else MeeshyIcons.Play, contentDescription = null, tint = ink)
            }
        }
    }
}

/** « Suivant », « fermer » : secondaires, donc un glyphe plus petit sur une cible étroite (36 dp) qui garde 48 dp de haut. */
@Composable
private fun MiniSecondaryButton(
    icon: ImageVector,
    label: String,
    tint: Color,
    onClick: () -> Unit,
    iconModifier: Modifier = Modifier,
) {
    Box(
        modifier = Modifier
            .width(SecondaryTargetWidth)
            .heightIn(min = BarTouchTarget)
            .pressable()
            .clickable(role = Role.Button, onClick = onClick)
            .semantics { contentDescription = label },
        contentAlignment = Alignment.Center,
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = iconModifier.size(SecondaryGlyph))
    }
}

@Composable
private fun MiniAudioPlayerBarBody(
    model: MiniAudioPlayerBarModel,
    primary: Color,
    secondary: Color,
    progress: () -> Float,
    onOpen: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = stringResource(R.string.mini_player_a11y_now_playing, model.senderName, model.conversationName)
    val openHint = stringResource(R.string.mini_player_a11y_open_hint)
    val percentFormat = remember { NumberFormat.getPercentInstance() }
    val currentOnOpen by rememberUpdatedState(onOpen)
    Row(
        modifier = modifier
            .clearAndSetSemantics {
                contentDescription = label
                stateDescription = percentFormat.format(MiniPlayerVisibility.percent(progress().toDouble()) / 100.0)
                role = Role.Button
                onClick(label = openHint) {
                    currentOnOpen()
                    true
                }
            }
            .pointerInput(Unit) { detectTapGestures { currentOnOpen() } },
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.smPlus),
    ) {
        MeeshyAvatar(
            name = model.senderName,
            size = AvatarSize,
            containerColor = model.avatarColor,
            presence = null,
            imageUrl = model.senderAvatarUrl,
            modifier = Modifier.avatarCutout(1.dp, MeeshyPalette.White.copy(alpha = AVATAR_RIM_ALPHA)),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = model.senderName,
                color = primary,
                fontSize = MeeshyFontSize.subhead,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = model.conversationName,
                color = secondary,
                fontSize = MeeshyFontSize.caption,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
