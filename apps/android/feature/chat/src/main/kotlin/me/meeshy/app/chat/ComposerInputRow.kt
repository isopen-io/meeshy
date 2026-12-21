package me.meeshy.app.chat

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Keyboard
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.composer.ComposerCounterState
import me.meeshy.sdk.model.composer.ComposerOneLineGeometry
import me.meeshy.sdk.model.composer.ComposerOneLineLayout
import me.meeshy.sdk.model.composer.ComposerRestLaw
import me.meeshy.sdk.model.composer.ComposerTrailingSlot
import me.meeshy.sdk.model.composer.ComposerVoiceBandLaw
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.kit.MeeshyBadge
import me.meeshy.ui.component.kit.MeeshyBadgeAnchor
import me.meeshy.ui.component.kit.MeeshyBadgeContent
import me.meeshy.ui.component.kit.MeeshyBadgeKind
import me.meeshy.ui.component.kit.MeeshyBadgeSize
import me.meeshy.ui.component.kit.MeeshyBadgeSurface
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.message.MessageComposerSendButton
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce que la ligne sait ouvrir ; une porte nulle n'est pas posée (loi 8). */
internal class ComposerLineActions(
    val onToggleTray: () -> Unit,
    val onRequestVoice: () -> Unit,
    val onWand: () -> Unit,
    val onMention: () -> Unit,
    val onEmojiRail: () -> Unit,
    val onLargeEmojis: () -> Unit,
    val onPickLanguage: (String) -> Unit,
    val onSend: () -> Unit,
    val onCamera: (() -> Unit)? = null,
    val onLibrary: (() -> Unit)? = null,
    val reduce: ComposerReduce? = null,
    /**
     * La touche d'action du clavier (`ImeAction.Send`) : la MÊME porte que Retour (iOS `handleSend`), qui décide seule
     * d'envoyer ou de vibrer au-delà de la limite (#24432). La ligne ne la filtre pas.
     */
    val onReturn: () -> Unit = onSend,
)

/**
 * **La ligne de saisie** (iOS `composerRow`, planche du 2026-12-17, A1–C2) : [ ce qui monte au-dessus de (+) · (+) ]
 * [ champ : baguette · texte · emoji · @ · langue au focus ] [ caméra · micro, À CÔTÉ du champ (#25394) ]
 * [ compteur au-dessus · sticker, Envoyer ou coche ]. Au repos ([atRest], [ComposerRestLaw]), le champ ne prend que la
 * moitié de la largeur, centré, et les portes rondes flottent autour de lui ; au focus il s'étend, d'un seul `morph`.
 * Elle ne décide rien : [placement] et [trailing] viennent des lois ([ComposerOneLineLayout], [ComposerTrailingSlot]) ;
 * elle MESURE sa largeur et la remet à [ComposerOneLineLayout.fit], pour que le texte garde de quoi s'écrire sur le
 * téléphone le plus étroit.
 */
@Composable
internal fun ComposerInputRow(
    fieldValue: TextFieldValue,
    onFieldChange: (TextFieldValue) -> Unit,
    placement: ComposerOneLineLayout.Placement,
    trailing: List<ComposerTrailingSlot.Item>,
    showsPlus: Boolean,
    attachmentTrayOpen: Boolean,
    sendEnabled: Boolean,
    accentColor: Color,
    actions: ComposerLineActions,
    secondaryColor: Color = MeeshyPalette.Indigo600,
    iconTint: Color = MeeshyTheme.tokens.textSecondary,
    protectionTint: Color? = null,
    languageCode: String = "",
    wandCount: Int = 0,
    wandOpen: Boolean = false,
    counter: ComposerCounterState = ComposerCounterState.Hidden,
    focusRequester: FocusRequester = remember { FocusRequester() },
    onFocusChange: (Boolean) -> Unit = {},
    placeholder: String? = null,
    fieldModifier: Modifier = Modifier,
    attachmentCount: Int = 0,
    /** Une prise vocale est en cours : (+) reste (+), la photo vient de la photothèque (I5, #24433, #24927). */
    recording: Boolean = false,
    /** La zone de maintien qui tient le micro ; `null` : le micro se touche comme un bouton. */
    holdState: ComposerHoldState? = null,
    /** La barre est au repos ([ComposerRestLaw]) : champ compact au centre (#25394). */
    atRest: Boolean = false,
) {
    val wand: @Composable () -> Unit = { ComposerWandButton(wandCount, iconTint, wandOpen, actions.onWand) }
    val mention: @Composable () -> Unit = { ComposerMentionDoor(accentColor, actions.onMention) }
    val photoDoor = photoDoorAction(recording, actions)
    val hasPhotoDoor = photoDoor != null
    val photoDoorLabel = stringResource(photoDoorLabelRes(recording))
    val languagePillDp = rememberComposerLanguagePillWidthDp(languageCode)
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val room = ComposerOneLineLayout.Room(
            rowWidthDp = if (constraints.hasBoundedWidth) maxWidth.value else 0f,
            plus = showsPlus,
            trailing = trailing.isNotEmpty() || counter is ComposerCounterState.Visible,
            languagePillDp = languagePillDp,
            fieldCapDp = if (atRest) maxWidth.value * ComposerRestLaw.FIELD_SHARE else Float.POSITIVE_INFINITY,
        )
        val drawn = remember(placement, room, hasPhotoDoor) {
            ComposerOneLineLayout.fit(if (hasPhotoDoor) placement else placement.copy(camera = false), room)
        }
        val fieldFraction by animateFloatAsState(
            targetValue = ComposerRestLaw.fieldFraction(atRest),
            animationSpec = MeeshyMotion.spec(MeeshyMotionToken.Morph, LocalReduceMotion.current),
            label = "composer-field-fraction",
        )
        val fieldWidth = maxWidth * fieldFraction
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = ComposerOneLineGeometry.ROW_INSET_DP.dp, vertical = MeeshySpacing.smPlus),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(ComposerOneLineGeometry.GAP_DP.dp, Alignment.CenterHorizontally),
        ) {
            if (showsPlus || drawn.aboveAdd.isNotEmpty()) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    drawn.aboveAdd.forEach { item ->
                        when (item) {
                            ComposerOneLineLayout.AboveAdd.MENTION -> mention()
                            ComposerOneLineLayout.AboveAdd.WAND -> wand()
                        }
                    }
                    if (showsPlus) {
                        ComposerAttachButton(
                            trayOpen = attachmentTrayOpen,
                            tint = iconTint,
                            count = attachmentCount,
                            accentColor = accentColor,
                            onClick = actions.onToggleTray,
                            onHold = photoDoor,
                            holdLabel = photoDoorLabel,
                            reduce = actions.reduce,
                        )
                    }
                }
            }
            // Le champ et les portes posées à côté de lui (#25394) vont ensemble, à l'écart serré des portes rondes.
            Row(
                modifier = Modifier.weight(1f, fill = false),
                verticalAlignment = Alignment.Bottom,
                horizontalArrangement = Arrangement.spacedBy(ComposerOneLineGeometry.BESIDE_GAP_DP.dp),
            ) {
                ComposerInputCapsule(
                    value = fieldValue,
                    onValueChange = onFieldChange,
                    accentColor = accentColor,
                    onSend = actions.onReturn,
                    modifier = Modifier.weight(1f, fill = false).width(fieldWidth).testTag(COMPOSER_FIELD_TAG),
                    showMic = false,
                    fieldWand = if (drawn.wand == ComposerOneLineLayout.Spot.FIELD) wand else null,
                    fieldTrailing = fieldTrailing(drawn, iconTint, accentColor, languageCode, actions, mention),
                    iconTint = iconTint,
                    protectionTint = protectionTint,
                    onRequestVoice = actions.onRequestVoice,
                    focusRequester = focusRequester,
                    onFocusChange = onFocusChange,
                    placeholder = if (recording) stringResource(R.string.composer_recording_placeholder) else placeholder,
                    fieldModifier = fieldModifier,
                    holdState = holdState,
                )
                ComposerBesideDoors(drawn, recording, iconTint, actions, holdState)
            }
            if (trailing.isNotEmpty() || counter is ComposerCounterState.Visible) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    ComposerCharacterCounter(counter)
                    ComposerTrailingAction(
                        item = trailing.firstOrNull(),
                        sendEnabled = sendEnabled,
                        accentColor = protectionTint ?: accentColor,
                        secondaryColor = if (protectionTint != null) protectionTint.copy(alpha = 0.75f) else secondaryColor,
                        iconTint = iconTint,
                        actions = actions,
                    )
                }
            }
        }
    }
}

/** La porte photo de la fin du champ : la caméra, ou la photothèque pendant une prise (I5) ; `null` si elle n'est pas offerte. */
private fun photoDoorAction(recording: Boolean, actions: ComposerLineActions): (() -> Unit)? =
    when (ComposerVoiceBandLaw.photoDoor(recording)) {
        ComposerVoiceBandLaw.PhotoDoor.CAMERA -> actions.onCamera
        ComposerVoiceBandLaw.PhotoDoor.LIBRARY -> actions.onLibrary
    }

private fun photoDoorLabelRes(recording: Boolean): Int =
    when (ComposerVoiceBandLaw.photoDoor(recording)) {
        ComposerVoiceBandLaw.PhotoDoor.CAMERA -> R.string.composer_attach_camera
        ComposerVoiceBandLaw.PhotoDoor.LIBRARY -> R.string.composer_recording_add_image
    }

internal const val COMPOSER_FIELD_TAG = "composer-field"
internal const val COMPOSER_BESIDE_TAG = "composer-beside-doors"

/**
 * **La caméra et le micro sortent du champ** (#25394, iOS `ComposerFieldSideDoors`) : deux portes rondes de verre posées
 * à côté de la capsule, hors d'elle, au repos comme au focus. La caméra ouvre la caméra au toucher et la photothèque à
 * l'appui long ; pendant une prise, elle devient la photothèque (I5). Le micro reste la porte du maintien.
 */
@Composable
private fun ComposerBesideDoors(
    placement: ComposerOneLineLayout.Placement,
    recording: Boolean,
    iconTint: Color,
    actions: ComposerLineActions,
    holdState: ComposerHoldState?,
) {
    if (placement.besideDoors == 0) return
    Row(
        modifier = Modifier.testTag(COMPOSER_BESIDE_TAG),
        verticalAlignment = Alignment.Bottom,
        horizontalArrangement = Arrangement.spacedBy(ComposerOneLineGeometry.BESIDE_GAP_DP.dp),
    ) {
        if (placement.camera) {
            BesideGlass {
                when (ComposerVoiceBandLaw.photoDoor(recording)) {
                    ComposerVoiceBandLaw.PhotoDoor.LIBRARY -> actions.onLibrary?.let { ComposerLibraryDoor(iconTint, it) }
                    ComposerVoiceBandLaw.PhotoDoor.CAMERA -> actions.onCamera?.let { ComposerCameraDoor(iconTint, it, actions.onLibrary) }
                }
            }
        }
        if (placement.mic) {
            BesideGlass { ComposerMicDoor(iconTint = iconTint, onRequestVoice = actions.onRequestVoice, holdState = holdState) }
        }
    }
}

@Composable
private fun BesideGlass(content: @Composable () -> Unit) {
    MeeshyGlass(modifier = Modifier.size(ComposerOneLineGeometry.SIDE_DOOR_DP.dp), shape = CircleShape) {
        Box(modifier = Modifier.matchParentSize(), contentAlignment = Alignment.Center) { content() }
    }
}

/** La fin du champ (A3, B1) : l'emoji, (@), puis la langue avec le focus. */
private fun fieldTrailing(
    placement: ComposerOneLineLayout.Placement,
    iconTint: Color,
    accentColor: Color,
    languageCode: String,
    actions: ComposerLineActions,
    mention: @Composable () -> Unit,
): (@Composable () -> Unit)? {
    val end = placement.fieldEnd
    val hasAny = placement.emoji || placement.mention == ComposerOneLineLayout.Spot.FIELD ||
        end != ComposerOneLineLayout.FieldEnd.NONE
    if (!hasAny) return null
    return {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (placement.emoji) {
                ComposerHoldDoor(
                    icon = MeeshyIcons.Emoji,
                    label = stringResource(R.string.composer_emoji_door),
                    tint = iconTint,
                    onTap = actions.onEmojiRail,
                    holdLabel = stringResource(R.string.composer_emoji_large),
                    onHold = actions.onLargeEmojis,
                )
            }
            if (placement.mention == ComposerOneLineLayout.Spot.FIELD) mention()
            when (end) {
                ComposerOneLineLayout.FieldEnd.LANGUAGE -> Box(Modifier.padding(end = LANGUAGE_PILL_END_MARGIN)) {
                    ComposerLanguagePill(
                        languageCode = languageCode,
                        tint = iconTint,
                        accentColor = accentColor,
                        onPick = actions.onPickLanguage,
                    )
                }
                ComposerOneLineLayout.FieldEnd.NONE -> Unit
            }
        }
    }
}

/**
 * Le bouton de droite (C1, C2, décision 21) : le sticker, Envoyer ou la coche d'édition, un seul à la fois, qui se
 * remplacent en « tourbillon » (échelle 0,6 + fondu). Chacun sait réduire la barre (D1). Le sticker est l'emoji du champ
 * monté à droite au palier long : toucher pose la rangée d'emojis, l'appui long ouvre le panneau en grand (C3) ; la
 * feuille de stickers a sa tuile dans le panneau de (+), à tout palier.
 */
@Composable
private fun ComposerTrailingAction(
    item: ComposerTrailingSlot.Item?,
    sendEnabled: Boolean,
    accentColor: Color,
    secondaryColor: Color,
    iconTint: Color,
    actions: ComposerLineActions,
) {
    val reduceMotion = LocalReduceMotion.current
    AnimatedContent(
        targetState = item,
        transitionSpec = {
            val spec = spring<Float>(dampingRatio = 0.86f, stiffness = MeeshyMotion.stiffnessForResponse(0.3f))
            if (reduceMotion) {
                fadeIn() togetherWith fadeOut()
            } else {
                (scaleIn(spec, initialScale = 0.6f) + fadeIn()) togetherWith (scaleOut(spec, targetScale = 0.6f) + fadeOut())
            }
        },
        contentAlignment = Alignment.BottomEnd,
        label = "composer-trailing-action",
    ) { shown ->
        when (shown) {
            ComposerTrailingSlot.Item.STICKER -> ComposerHoldDoor(
                icon = MeeshyIcons.Sticker,
                label = stringResource(R.string.composer_attach_sticker),
                tint = iconTint,
                onTap = actions.onEmojiRail,
                holdLabel = stringResource(R.string.composer_emoji_large),
                onHold = actions.onLargeEmojis,
                reduce = actions.reduce,
            )
            ComposerTrailingSlot.Item.SEND -> ComposerSendButton(
                enabled = sendEnabled,
                accentColor = accentColor,
                secondaryColor = secondaryColor,
                onSend = actions.onSend,
                reduce = actions.reduce,
            )
            ComposerTrailingSlot.Item.SAVE_EDIT -> ComposerSaveEditButton(
                accentColor = accentColor,
                enabled = sendEnabled,
                onSave = actions.onSend,
                reduce = actions.reduce,
            )
            null -> Unit
        }
    }
}

/**
 * Le (+) des pièces jointes : rond de VERRE de 44, glyphe 20 qui tourne d'un quart de tour à
 * chaque ouverture ; carrousel ouvert, il devient le clavier qui le referme. L'appui long ouvre la caméra (G5), ou la
 * photothèque pendant une prise (I5), et le glissé vers le bas réduit la barre (D1), chacun avec son action TalkBack
 * nommée (J1, D4).
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ComposerAttachButton(
    trayOpen: Boolean,
    tint: Color,
    count: Int,
    accentColor: Color,
    onClick: () -> Unit,
    onHold: (() -> Unit)?,
    holdLabel: String,
    reduce: ComposerReduce?,
) {
    val haptics = rememberMeeshyHaptics()
    val actions = listOfNotNull(
        onHold?.let { open -> CustomAccessibilityAction(holdLabel) { open(); true } },
        reduceAction(reduce),
    )
    var turns by remember { mutableIntStateOf(0) }
    LaunchedEffect(trayOpen) { if (trayOpen) turns += 1 }
    val reduceMotion = LocalReduceMotion.current
    val rotation by animateFloatAsState(
        targetValue = if (reduceMotion) 0f else turns * 90f,
        animationSpec = spring(dampingRatio = 0.7f, stiffness = MeeshyMotion.stiffnessForResponse(0.3f)),
        label = "composer-attach-rotation",
    )
    val action = stringResource(if (trayOpen) R.string.composer_show_keyboard else R.string.chat_attach_open)
    val label = if (count > 0) {
        "$action, ${pluralStringResource(R.plurals.composer_plus_badge_count, count, count)}"
    } else {
        action
    }
    // Le (+) porte le nombre de pièces jointes (#22110, iOS `ComposerPlusBadgeView`) : la pastille du kit en coin.
    MeeshyBadgeAnchor(
        cutout = Color.Transparent,
        badge = {
            if (count > 0) {
                MeeshyBadge(
                    MeeshyBadgeContent.Count(count),
                    surface = MeeshyBadgeSurface.Solid,
                    kind = MeeshyBadgeKind.Accent,
                    tint = accentColor,
                    size = MeeshyBadgeSize.S18,
                )
            }
        },
    ) {
        Box(
            modifier = Modifier
                .size(ComposerOneLineGeometry.SIDE_DOOR_DP.dp)
                .composerInnerGlass(CircleShape)
                .composerReduceDrag(reduce)
                .combinedClickable(
                    role = Role.Button,
                    onClick = onClick,
                    onLongClickLabel = onHold?.let { holdLabel },
                    onLongClick = onHold?.let { open -> { haptics.medium(); open() } },
                )
                .semantics {
                    contentDescription = label
                    if (actions.isNotEmpty()) customActions = actions
                },
            contentAlignment = Alignment.Center,
        ) {
            if (trayOpen) {
                Icon(Icons.Filled.Keyboard, contentDescription = null, tint = tint, modifier = Modifier.size(19.dp))
            } else {
                Icon(MeeshyIcons.Add, contentDescription = null, tint = tint, modifier = Modifier.size(24.dp).rotate(rotation))
            }
        }
    }
}

/**
 * Envoyer (iOS `sendButton`, A5, C2) : cercle plein de 44 au dégradé accent -> secondaire, ombre de l'accent à 40 %,
 * avion en papier blanc. Il ne paraît que s'il y a quelque chose à envoyer ; bloqué (mode lent), il reste estompé.
 * Un toucher rebondit (1,08) ; le glissé vers le bas réduit la barre (D1).
 */
@Composable
private fun ComposerSendButton(
    enabled: Boolean,
    accentColor: Color,
    secondaryColor: Color,
    onSend: () -> Unit,
    reduce: ComposerReduce?,
) {
    val actions = listOfNotNull(reduceAction(reduce))
    MessageComposerSendButton(
        enabled = enabled,
        accentColor = accentColor,
        secondaryColor = secondaryColor,
        contentDescription = stringResource(R.string.chat_send),
        onSend = onSend,
        restsVisible = true,
        modifier = Modifier
            .composerReduceDrag(reduce)
            .semantics { if (actions.isNotEmpty()) customActions = actions },
    )
}
