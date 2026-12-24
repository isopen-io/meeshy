package me.meeshy.app.calls

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.feature.calls.R
import me.meeshy.sdk.model.call.CallBannerAnswerMorph
import me.meeshy.sdk.model.call.CallBannerExit
import me.meeshy.sdk.model.call.IncomingPreAnswer
import me.meeshy.sdk.model.call.VideoFilterPreset
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyOpacity
import me.meeshy.ui.theme.MeeshyRadius
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Cibles de la bannière : le plancher de 48 dp d'Android, au-dessus des 44 pt d'iOS ; Répondre, plus grand (iOS 52). */
internal val CALL_BANNER_TARGET = 48.dp
private val CALL_BANNER_ANSWER = 52.dp
private val CALL_BANNER_MAX_WIDTH = 560.dp

/** Le voile sur la vidéo de l'appelant : celui d'iOS (`MeeshyOpacity.medium`) plus le verre profond qu'iOS pose dessus. */
private const val CALL_BANNER_BACKDROP_VEIL = MeeshyOpacity.strong

/** L'aperçu de l'appelant garde le cadre portrait d'iOS (`CallInAppBannerMetrics.previewSize`, 76 × 104). */
private val CALL_BANNER_PREVIEW_WIDTH = 76.dp
private val CALL_BANNER_PREVIEW_HEIGHT = 104.dp
internal const val CALL_BANNER_AVATAR_TAG = "call-banner-avatar"
internal const val CALL_BANNER_PREVIEW_TAG = "call-banner-preview"

/** Ce que la bannière remonte à son hôte. [onMessage] nul : le refus n'a nulle part où écrire, « Message » disparaît. */
internal class CallInAppBannerActions(
    /** Le bouton vert, avec le cadre de la carte à cet instant : la vignette d'un appel vidéo en part (#24402). */
    val onAnswer: (CallBannerOrigin) -> Unit,
    val onDecline: () -> Unit,
    val onStow: () -> Unit,
    /**
     * La poignée tirée loin (iOS `openStep`) : décrocher puis plein écran — décrocher en grand se décide. Porte le cadre
     * étiré d'où l'écran d'appel part (`null` : mouvement réduit).
     */
    val onOpen: (CallBannerOrigin?) -> Unit,
    /** Le toucher de l'aperçu ou de l'avatar (iOS `expand`) : l'appel qui sonne passe en grand, SANS être décroché. */
    val onExpand: () -> Unit,
    val onToggleMicrophone: () -> Unit,
    val onToggleCamera: () -> Unit,
    val onMessage: (() -> Unit)?,
    /** Un look du tiroir du filtre (iOS `applyFilter`) ; sans effet sur l'autre bout avant le décroché. */
    val onApplyFilter: (VideoFilterPreset) -> Unit = {},
    /** Le son de l'aperçu de l'appelant (iOS `CallPreviewSoundButton`, style glyphe). */
    val onToggleSound: () -> Unit = {},
)

/**
 * **La grande bannière d'un appel entrant au premier plan** (#23185, iOS `CallInAppBannerView`) : un verre qui porte
 * l'appelant, puis la rangée de ses contrôles — micro et caméra (des CHOIX d'avant le décroché, rien ne part au pair),
 * « Message », refuser, répondre — et la poignée en bas. L'écran d'en dessous reste utilisable. Tirée vers le bas de
 * ≥ 200 dp, la carte [CallInAppBannerActions.onOpen] (répondre et plein écran) ; sous le doigt elle s'ÉTIRE vers le
 * plein écran ([CallInAppBannerStretch]) et l'écran d'appel part de ce cadre ; touchée à l'aperçu, elle
 * [CallInAppBannerActions.onExpand] (plein écran, l'appel sonne encore) ; poussée vers le haut, elle
 * [CallInAppBannerActions.onStow] (ranger SANS refuser) ; TalkBack lit la même chose en action « Ranger l'appel ».
 * « Réduire les animations » : elle paraît et part en fondu, sans glisser. Décrochée en vidéo par le bouton vert, elle
 * part d'un coup : la vignette reprend son cadre ([CallBannerAnswerHandoff]). Toute décision vit dans
 * [CallInAppBannerRule] et [CallBannerAnswerMorph].
 */
@Composable
internal fun CallInAppBanner(
    visible: Boolean,
    callerName: String,
    peerAvatarUrl: String?,
    isVideo: Boolean,
    choice: IncomingPreAnswer,
    actions: CallInAppBannerActions,
    modifier: Modifier = Modifier,
    selectedFilter: VideoFilterPreset = VideoFilterPreset.Natural,
    callerPreview: (@Composable () -> Unit)? = null,
    soundOffered: Boolean = false,
    soundAudible: Boolean = false,
    /** La vidéo de l'appelant qui tapisse la carte (iOS `CallPreviewBackdrop`) : tirée, la carte la découvre. */
    callerBackdrop: (@Composable (Modifier) -> Unit)? = null,
) {
    val reduceMotion = LocalReduceMotion.current
    // L'écran d'appel prend le relais de la carte étirée : elle s'en va d'un coup, sans glisser par-dessus lui.
    var handingOff by remember { mutableStateOf(false) }
    LaunchedEffect(visible) { if (visible) handingOff = false }
    MeeshyTheme(darkTheme = true) {
        AnimatedVisibility(
            visible = visible,
            modifier = modifier,
            enter = if (reduceMotion) fadeIn() else slideInVertically { -it } + fadeIn(),
            exit = when (
                CallBannerAnswerMorph.bannerExit(
                    handingOff = handingOff || CallBannerAnswerHandoff.arrival != null,
                    reduceMotion = reduceMotion,
                )
            ) {
                CallBannerExit.HandOff -> ExitTransition.None
                CallBannerExit.Fade -> fadeOut()
                CallBannerExit.Slide -> slideOutVertically { -it } + fadeOut()
            },
        ) {
            CallInAppBannerCard(
                callerName, peerAvatarUrl, isVideo, choice, actions, selectedFilter, callerPreview, soundOffered, soundAudible,
                reduceMotion = reduceMotion,
                onHandOff = { handingOff = true },
                callerBackdrop = callerBackdrop,
            )
        }
    }
}

@Composable
private fun CallInAppBannerCard(
    callerName: String,
    peerAvatarUrl: String?,
    isVideo: Boolean,
    choice: IncomingPreAnswer,
    actions: CallInAppBannerActions,
    selectedFilter: VideoFilterPreset,
    callerPreview: (@Composable () -> Unit)?,
    soundOffered: Boolean,
    soundAudible: Boolean,
    reduceMotion: Boolean,
    onHandOff: () -> Unit,
    callerBackdrop: (@Composable (Modifier) -> Unit)?,
) {
    var filterTrayOpen by remember { mutableStateOf(false) }
    val pull = rememberCallBannerPull()
    val density = LocalDensity.current.density
    val typeLabel = stringResource(if (isVideo) R.string.call_incoming_video else R.string.call_incoming_audio)
    val announcement = stringResource(R.string.call_incoming_a11y, typeLabel, callerName)
    val stowLabel = stringResource(R.string.call_banner_stow)
    val fullScreenLabel = stringResource(R.string.call_group_fullscreen_enter)
    CallGlassPlate(
        modifier = Modifier
            .padding(horizontal = MeeshySpacing.sm * pull.margins)
            .padding(top = MeeshySpacing.xs * pull.margins)
            .widthIn(max = CALL_BANNER_MAX_WIDTH)
            .fillMaxWidth()
            .onGloballyPositioned { pull.bounds = it.boundsInWindow() }
            .graphicsLayer { translationY = pull.offsetPx }
            .draggable(
                state = pull.drag,
                orientation = Orientation.Vertical,
                onDragStarted = { pull.start() },
                onDragStopped = { velocity ->
                    val translation = pull.travelledDp
                    val outcome = CallInAppBannerRule.dragOutcome(
                        translationDp = translation,
                        predictedTranslationDp = CallInAppBannerRule.predicted(translation, velocity / density),
                    )
                    when (outcome) {
                        // La carte reste étirée : l'écran d'appel part d'elle.
                        CallBannerDrag.Open -> {
                            val origin = CallBannerReveal.handOff(pull.origin(), reduceMotion)
                            if (origin != null) onHandOff()
                            actions.onOpen(origin)
                        }
                        CallBannerDrag.Stow -> {
                            pull.rest()
                            actions.onStow()
                        }
                        CallBannerDrag.Settle -> pull.settle(reduceMotion)
                    }
                },
            )
            .semantics {
                contentDescription = announcement
                liveRegion = LiveRegionMode.Assertive
                customActions = listOf(CustomAccessibilityAction(stowLabel) { actions.onStow(); true })
            },
        shape = RoundedCornerShape(pull.radiusDp.dp),
    ) {
        callerBackdrop?.let { BannerBackdrop(it) }
        // La marge latérale est posée par chaque rangée : celle des contrôles la rogne en fenêtre étroite.
        Column(
            modifier = Modifier.padding(top = MeeshySpacing.md),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            BannerHeader(callerName, peerAvatarUrl, typeLabel, callerPreview, soundOffered, soundAudible, fullScreenLabel, actions.onExpand, actions.onToggleSound)
            if (filterTrayOpen) {
                BannerFilterTray(isVideo, selectedFilter, actions.onApplyFilter, onClose = { filterTrayOpen = false })
            } else {
                BannerControls(
                    isVideo, choice, selectedFilter, actions,
                    onAnswer = { actions.onAnswer(pull.origin()) },
                    onOpenFilters = { filterTrayOpen = true },
                )
            }
            BannerGrabber(
                stowLabel = stowLabel,
                hint = stringResource(R.string.call_banner_stow_hint),
                onStow = actions.onStow,
                modifier = Modifier.padding(top = pull.stretchDp.dp),
            )
        }
    }
}

/**
 * L'appelant : sa vidéo d'aperçu REMPLACE l'avatar dès qu'elle joue ([callerPreview] non nul, iOS `CallParticipantVisual`
 * derrière la carte), le nom et le type, puis le bouton de son de l'aperçu quand il est offert. L'aperçu ou l'avatar est
 * le bouton du plein écran (iOS `Button(action: actions.expand) { preview }`), lu « Plein écran » par TalkBack : il
 * montre l'appel qui sonne en grand et ne décroche JAMAIS — seul « Répondre » ou la poignée tirée loin ouvrent le micro ; le nom
 * et le son restent hors de lui, et la carte annonce déjà l'appelant. L'aperçu n'arrive que sous le consentement de
 * l'appelant : sans lui, [callerPreview] est nul et rien d'autre que l'avatar ne se montre.
 */
@Composable
private fun BannerHeader(
    callerName: String,
    peerAvatarUrl: String?,
    typeLabel: String,
    callerPreview: (@Composable () -> Unit)?,
    soundOffered: Boolean,
    soundAudible: Boolean,
    fullScreenLabel: String,
    onExpand: () -> Unit,
    onToggleSound: () -> Unit,
) {
    val tokens = MeeshyTheme.tokens
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.md),
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val showsAvatar = CallInAppBannerRule.showsAvatar(previewPlaysVideo = callerPreview != null)
        Box(
            modifier = Modifier
                .then(if (showsAvatar) Modifier else Modifier.callFrameEdgeShadow(RoundedCornerShape(MeeshyRadius.lg)))
                .clip(if (showsAvatar) CircleShape else RoundedCornerShape(MeeshyRadius.lg))
                .clickable(role = Role.Button, onClick = onExpand)
                .clearAndSetSemantics { contentDescription = fullScreenLabel },
        ) {
            if (showsAvatar) {
                Box(Modifier.testTag(CALL_BANNER_AVATAR_TAG)) {
                    MeeshyAvatar(name = callerName, size = 48.dp, containerColor = tokens.warning, imageUrl = peerAvatarUrl)
                }
            } else {
                Box(
                    modifier = Modifier
                        .size(width = CALL_BANNER_PREVIEW_WIDTH, height = CALL_BANNER_PREVIEW_HEIGHT)
                        .clip(RoundedCornerShape(MeeshyRadius.lg))
                        .testTag(CALL_BANNER_PREVIEW_TAG),
                ) { callerPreview?.invoke() }
            }
        }
        Column(modifier = Modifier.weight(1f).clearAndSetSemantics { }) {
            Text(
                text = callerName,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold,
                color = tokens.textPrimary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(text = typeLabel, style = MaterialTheme.typography.bodySmall, color = tokens.textSecondary, maxLines = 1)
        }
        if (soundOffered) BannerSoundButton(isAudible = soundAudible, onToggle = onToggleSound)
    }
}

/** Le son de l'aperçu, en glyphe (iOS `CallPreviewSoundButton(style: .glyph)`) : l'état se lit, le geste suivant se dit. */
@Composable
private fun BannerSoundButton(isAudible: Boolean, onToggle: () -> Unit) {
    CallPillButton(
        icon = if (isAudible) MeeshyIcons.VolumeUp else MeeshyIcons.VolumeOff,
        kind = if (isAudible) CallPillKind.Active else CallPillKind.Normal,
        label = stringResource(if (isAudible) R.string.call_preview_sound_off else R.string.call_preview_sound_on),
        hint = stringResource(R.string.call_preview_sound_hint),
        toggleState = isAudible,
        diameter = CALL_BANNER_TARGET,
        onClick = onToggle,
    )
}

/**
 * La rangée des contrôles, de gauche à droite comme iOS, chacun dans une part égale de la largeur. Sa marge cède en
 * fenêtre étroite ([CallInAppBannerRule.controlsInsetDp]) : six contrôles gardent chacun leurs 48 dp.
 */
@Composable
private fun BannerControls(
    isVideo: Boolean,
    choice: IncomingPreAnswer,
    selectedFilter: VideoFilterPreset,
    actions: CallInAppBannerActions,
    onAnswer: () -> Unit,
    onOpenFilters: () -> Unit,
) {
    val controls = CallInAppBannerRule.shown(isVideo, canReply = actions.onMessage != null)
    BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
        val inset = CallInAppBannerRule.controlsInsetDp(
            rowWidthDp = maxWidth.value,
            controls = controls.size,
            targetDp = CALL_BANNER_TARGET.value,
            marginDp = MeeshySpacing.md.value,
        ).dp
        Row(modifier = Modifier.fillMaxWidth().padding(horizontal = inset), verticalAlignment = Alignment.CenterVertically) {
            controls.forEach { control ->
                Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    BannerControl(control, isVideo, choice, selectedFilter, actions, onAnswer, onOpenFilters)
                }
            }
        }
    }
}

@Composable
private fun BannerControl(
    control: CallBannerControl,
    isVideo: Boolean,
    choice: IncomingPreAnswer,
    selectedFilter: VideoFilterPreset,
    actions: CallInAppBannerActions,
    onAnswer: () -> Unit,
    onOpenFilters: () -> Unit,
) {
    when (control) {
        CallBannerControl.Microphone -> CallPillButton(
            icon = if (choice.microphoneOn) MeeshyIcons.Mic else MeeshyIcons.MicOff,
            kind = if (choice.microphoneOn) CallPillKind.Normal else CallPillKind.Active,
            label = stringResource(if (choice.microphoneOn) R.string.call_control_mute_label else R.string.call_control_unmute_label),
            toggleState = !choice.microphoneOn,
            diameter = CALL_BANNER_TARGET,
            onClick = actions.onToggleMicrophone,
        )
        CallBannerControl.Camera -> CallPillButton(
            icon = if (choice.cameraOn) MeeshyIcons.Video else MeeshyIcons.VideoOff,
            kind = if (choice.cameraOn) CallPillKind.Active else CallPillKind.Normal,
            label = stringResource(if (choice.cameraOn) R.string.call_control_camera_off else R.string.call_control_camera_on),
            toggleState = choice.cameraOn,
            diameter = CALL_BANNER_TARGET,
            onClick = actions.onToggleCamera,
        )
        CallBannerControl.Message -> actions.onMessage?.let { open ->
            CallPillButton(
                icon = MeeshyIcons.MessageFilled,
                kind = CallPillKind.Normal,
                label = stringResource(R.string.call_decline_open_label),
                hint = stringResource(R.string.call_decline_open_hint),
                diameter = CALL_BANNER_TARGET,
                onClick = open,
            )
        }
        CallBannerControl.Decline -> CallPillButton(
            icon = MeeshyIcons.CallEnd,
            kind = CallPillKind.Destructive,
            label = stringResource(R.string.call_banner_decline_label),
            hint = stringResource(R.string.call_incoming_decline_hint),
            diameter = CALL_BANNER_TARGET,
            onClick = actions.onDecline,
        )
        CallBannerControl.Answer -> AnswerDisc(answersInVideo = CallInAppBannerRule.asksCamera(choice, isVideo), onClick = onAnswer)
        CallBannerControl.Filter -> {
            // Le look en cours se dit comme un état (iOS `accessibilityValue(presetName)`), le nom du contrôle reste.
            val look = stringResource(presetName(selectedFilter))
            CallPillButton(
                icon = MeeshyIcons.PhotoFilter,
                kind = if (CallInAppBannerRule.filterIsLit(selectedFilter)) CallPillKind.Active else CallPillKind.Normal,
                label = stringResource(R.string.call_banner_filter),
                diameter = CALL_BANNER_TARGET,
                onClick = onOpenFilters,
                modifier = Modifier.semantics { stateDescription = look },
            )
        }
    }
}

/** Répondre : le verre teinté du vert de l'appel (iOS `meeshyGlass(tint: success)`), plus grand que ses voisins. */
@Composable
private fun AnswerDisc(answersInVideo: Boolean, onClick: () -> Unit) {
    val description = stringResource(R.string.call_banner_answer_label)
    val hint = stringResource(R.string.call_incoming_accept_hint)
    val fill = MeeshyTheme.tokens.success
    val source = remember { MutableInteractionSource() }
    val pressed by source.collectIsPressedAsState()
    CallGlassPlate(
        modifier = Modifier
            .size(CALL_BANNER_ANSWER)
            .clickable(interactionSource = source, indication = null, onClickLabel = hint, role = Role.Button, onClick = onClick)
            .semantics { contentDescription = description },
        shape = CircleShape,
        tint = fill,
        liquid = true,
    ) {
        Box(Modifier.matchParentSize().background(fill).background(CallButtonFill.pressedHighlight(pressed)))
        Icon(
            imageVector = if (answersInVideo) MeeshyIcons.Video else MeeshyIcons.Call,
            contentDescription = null,
            tint = CallPalette.inkOn(fill),
            modifier = Modifier.align(Alignment.Center),
        )
    }
}

/**
 * iOS `CallPreviewBackdrop` — derrière la sonnerie, la vidéo de l'appelant tapisse toute la carte, voilée pour que les
 * contrôles restent lisibles : la carte tirée la découvre de plus en plus (#24325). Décorative, comme sur iOS.
 */
@Composable
private fun BoxScope.BannerBackdrop(backdrop: @Composable (Modifier) -> Unit) {
    backdrop(Modifier.matchParentSize())
    Box(Modifier.matchParentSize().background(Color.Black.copy(alpha = CALL_BANNER_BACKDROP_VEIL)))
}

@Composable
private fun BannerGrabber(stowLabel: String, hint: String, onStow: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier = modifier
            .fillMaxWidth()
            .height(CALL_BANNER_TARGET)
            .clickable(onClickLabel = hint, role = Role.Button, onClick = onStow)
            .semantics { contentDescription = stowLabel },
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .width(36.dp)
                .height(5.dp)
                .clip(CircleShape)
                .background(MeeshyTheme.tokens.textSecondary.copy(alpha = 0.6f)),
        )
    }
}

/**
 * Le tiroir du filtre d'un appel vidéo (iOS `filters` + `trayRow`) : « Annuler » le referme, puis les looks de
 * l'image, dans [CallInAppBannerRule.filterTray]. Sur Android l'isolation de la voix n'a pas de sélecteur
 * système : la chaîne audio de l'appel la porte toujours (bruit, écho, gain), donc elle se DIT en texte d'état
 * ([CallInAppBannerRule.statesVoiceIsolation]) et ne se touche pas — un contrôle qui ne ferait rien n'existerait pas.
 */
@Composable
private fun BannerFilterTray(
    isVideo: Boolean,
    selected: VideoFilterPreset,
    onApply: (VideoFilterPreset) -> Unit,
    onClose: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = MeeshySpacing.md),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
    ) {
        CallPillButton(
            icon = MeeshyIcons.Close,
            kind = CallPillKind.Normal,
            label = stringResource(R.string.call_decline_cancel),
            diameter = CALL_BANNER_TARGET,
            onClick = onClose,
        )
        Row(
            modifier = Modifier.weight(1f).horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (CallInAppBannerRule.statesVoiceIsolation(isVideo)) {
                Text(
                    text = stringResource(R.string.call_banner_voice_isolation_on),
                    style = MaterialTheme.typography.labelMedium,
                    color = MeeshyTheme.tokens.textSecondary,
                    maxLines = 1,
                )
            }
            CallInAppBannerRule.filterTray(isVideo).forEach { preset ->
                BannerChip(stringResource(presetName(preset)), isSelected = preset == selected, onClick = { onApply(preset) })
            }
        }
    }
}

@Composable
private fun BannerChip(text: String, isSelected: Boolean, onClick: () -> Unit) {
    val base = Modifier
        .defaultMinSize(minHeight = CALL_BANNER_TARGET)
        .clip(CircleShape)
        .background(if (isSelected) Color.White else Color.White.copy(alpha = 0.12f))
    Box(
        modifier = base
            .clickable(role = Role.Button, onClick = onClick)
            .semantics(mergeDescendants = true) { selected = isSelected }
            .padding(horizontal = MeeshySpacing.lg),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = if (isSelected) FontWeight.Bold else FontWeight.Medium,
            color = if (isSelected) CallPalette.BrandDeep else Color.White,
            maxLines = 1,
        )
    }
}
