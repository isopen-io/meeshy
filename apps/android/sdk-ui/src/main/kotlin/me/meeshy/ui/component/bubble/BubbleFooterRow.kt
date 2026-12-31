package me.meeshy.ui.component.bubble

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import me.meeshy.sdk.translation.TranslationAction
import me.meeshy.ui.component.kit.TranslationActionMark
import me.meeshy.ui.component.kit.TranslationMarkFace
import me.meeshy.ui.component.kit.translationTakesOwnLine
import me.meeshy.ui.theme.MeeshyMessageStateColors
import me.meeshy.ui.component.protection.FlameEyeGlyph
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import me.meeshy.sdk.model.DisplayName
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.ui.R
import me.meeshy.ui.component.MeeshyAvatar
import me.meeshy.ui.component.rememberConversationHere
import me.meeshy.ui.component.rememberPresence
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.motion.bounceOnTap
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.theme.hexColor

/**
 * Le pied d'une bulle, port d'iOS `BubbleFooter` (mode `.row`) :
 *  - sans identité : `[metaLeading] Spacer(min 4) [metaTrailing]` ;
 *  - avec identité (dernière bulle d'une suite reçue, en groupe) : l'avatar 32 de l'auteur, puis
 *    une colonne — ligne 1 : nom tronqué à 16 graphèmes en 13 sp semi-gras, méta à gauche, heure à
 *    droite ; ligne 2 : « @pseudo » en 11 sp. Tap sur l'avatar → fiche profil.
 *
 * metaLeading = compte à rebours éphémère, marque-page, puis la rangée de drapeaux compacts — ou,
 * s'il n'y a aucun drapeau, le glyphe « traduit » indigo. metaTrailing = crayon « modifié », heure
 * `HH:mm` en 12 sp medium, puis la coche d'un message envoyé.
 */
@Composable
internal fun BubbleFooterRow(
    content: BubbleContent,
    onColor: Color,
    onShowLanguage: ((String?) -> Unit)? = null,
    onTranslate: (() -> Unit)? = null,
    onSenderTap: (() -> Unit)? = null,
    onShowReadStatus: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val metaColor = if (content.isOutgoing) onColor.copy(alpha = 0.7f) else MeeshyTheme.tokens.textMuted
    val identityName = content.senderName?.takeIf { content.showSenderName && !content.isOutgoing }
    if (onShowLanguage != null && content.markedTranslation != TranslationAction.None && translationTakesOwnLine()) {
        Column(modifier) {
            BubbleFooterMark(content, onColor, metaColor, onShowLanguage, onTranslate)
            BubbleFooterRow(content, onColor, onSenderTap = onSenderTap, onShowReadStatus = onShowReadStatus)
        }
    } else if (identityName != null) {
        BubbleIdentityFooter(
            content = content,
            name = identityName,
            onColor = onColor,
            metaColor = metaColor,
            onShowLanguage = onShowLanguage,
            onTranslate = onTranslate,
            onSenderTap = onSenderTap,
            onShowReadStatus = onShowReadStatus,
            modifier = modifier,
        )
    } else {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = modifier) {
            BubbleMetaLeading(content, onColor, metaColor, onShowLanguage, onTranslate)
            Spacer(Modifier.weight(1f).widthIn(min = MeeshySpacing.xs))
            BubbleMetaTrailing(content, metaColor, onFill = content.isOutgoing, onShowReadStatus = onShowReadStatus)
        }
    }
}

@Composable
private fun BubbleIdentityFooter(
    content: BubbleContent,
    name: String,
    onColor: Color,
    metaColor: Color,
    onShowLanguage: ((String?) -> Unit)?,
    onTranslate: (() -> Unit)?,
    onSenderTap: (() -> Unit)?,
    onShowReadStatus: (() -> Unit)?,
    modifier: Modifier,
) {
    val senderColor = content.senderColorHex?.let { hexColor(it, MeeshyPalette.Indigo500) } ?: MeeshyPalette.Indigo500
    val profileLabel = stringResource(R.string.bubble_view_profile)
    Row(
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.sm),
        modifier = modifier,
    ) {
        Box {
            val avatarModifier = if (onSenderTap == null) {
                Modifier
            } else {
                Modifier.pressable().clickable(
                    interactionSource = null,
                    indication = ripple(bounded = false, radius = (AvatarContext.MessageBubble.size / 2).dp),
                    onClickLabel = profileLabel,
                    role = Role.Button,
                    onClick = onSenderTap,
                )
            }
            if (content.senderIsAnonymous) {
                BubbleSenderGhost(size = AvatarContext.MessageBubble.size.dp, color = senderColor, modifier = Modifier.clip(CircleShape).then(avatarModifier))
            } else {
                MeeshyAvatar(
                    name = name,
                    context = AvatarContext.MessageBubble,
                    containerColor = senderColor,
                    imageUrl = content.senderAvatarUrl,
                    presence = rememberPresence(content.senderProfile?.userId),
                    here = rememberConversationHere(content.senderProfile?.userId, content.viewingConversationId),
                    decorRing = content.senderRing,
                    modifier = avatarModifier,
                )
            }
        }
        Column(
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
            modifier = Modifier.weight(1f, fill = false),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                // Le nom cède sa place (ellipse) avant l'heure : l'heure ne se rogne jamais.
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.weight(1f),
                ) {
                    Text(
                        text = DisplayName.truncated(name),
                        fontSize = MeeshyFontSize.subhead,
                        fontWeight = FontWeight.SemiBold,
                        color = onColor,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false).padding(end = MeeshySpacing.xs),
                    )
                    BubbleMetaLeading(content, onColor, metaColor, onShowLanguage, onTranslate)
                }
                Spacer(Modifier.width(MeeshySpacing.xs))
                BubbleMetaTrailing(content, metaColor, onFill = content.isOutgoing, onShowReadStatus = onShowReadStatus)
            }
            content.senderUsername?.let { username ->
                Text(
                    text = "@$username",
                    fontSize = MeeshyFontSize.footnote,
                    color = metaColor.copy(alpha = metaColor.alpha * 0.85f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun BubbleMetaLeading(
    content: BubbleContent,
    onColor: Color,
    metaColor: Color,
    onShowLanguage: ((String?) -> Unit)?,
    onTranslate: (() -> Unit)?,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xxs),
    ) {
        if (!content.isDeleted && !content.isAfterRead) {
            EphemeralCountdownBadge(expiresAtIso = content.expiresAtIso)
        }
        if (content.isAfterRead) {
            val afterReadLabel = stringResource(R.string.bubble_protection_after_read)
            FlameEyeGlyph(
                size = 12.dp,
                tint = MeeshyMessageStateColors.Ephemeral,
                modifier = Modifier.semantics { contentDescription = afterReadLabel },
            )
        }
        if (content.isStarred && !content.isDeleted) {
            Icon(
                imageVector = Icons.Filled.Bookmark,
                contentDescription = stringResource(R.string.bubble_starred),
                tint = metaColor,
                modifier = Modifier.size(12.dp),
            )
        }
        if (onShowLanguage != null) {
            BubbleFooterMark(content, onColor, metaColor, onShowLanguage, onTranslate)
        }
    }
}

@Composable
private fun BubbleFooterMark(content: BubbleContent, onColor: Color, metaColor: Color, onShowLanguage: (String?) -> Unit, onTranslate: (() -> Unit)?) {
    TranslationActionMark(
        action = content.markedTranslation,
        onToggle = onShowLanguage,
        tint = metaColor,
        statusInk = onColor.takeIf { content.isOutgoing },
        onExplore = onTranslate,
        listens = content.listensToTranslation,
        face = TranslationMarkFace.Flag(content.originalLanguage),
    )
}

/**
 * Drapeau compact du registre de pied (iOS `LanguageFlagChip` compact) : le drapeau seul dans une
 * cible de 22 dp, souligné de la couleur de sa langue quand c'est la langue affichée ; une langue
 * configurée encore sans traduction se lit atténuée.
 */
@Composable
internal fun CompactFlagChip(
    chip: LanguageChip,
    onColor: Color,
    onFlagTap: ((String) -> Unit)?,
) {
    val accent = chip.info?.colorHex?.let { hexColor(it, onColor) } ?: onColor
    val label = chip.info?.name ?: chip.code
    val reduce = LocalReduceMotion.current
    val bar by animateColorAsState(
        if (chip.isActive) accent else Color.Transparent,
        meeshySpec(reduce, MeeshyMotion.springFast()),
        label = "flagBar",
    )
    val barWidth by animateDpAsState(
        if (chip.isActive) FLAG_BAR_WIDTH else 0.dp,
        meeshySpec(reduce, MeeshyMotion.springFast()),
        label = "flagBarWidth",
    )
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
        modifier = Modifier
            .then(if (onFlagTap == null) Modifier else Modifier.bounceOnTap())
            .sizeIn(minWidth = 22.dp, minHeight = 22.dp)
            .clip(RoundedCornerShape(MeeshySpacing.xs))
            .let { base ->
                if (onFlagTap == null) base
                else base.clickable { onFlagTap(chip.code) }.semantics { role = Role.Button }
            }
            .semantics(mergeDescendants = true) { contentDescription = label },
    ) {
        Text(
            text = chip.info?.flag ?: chip.code.uppercase(),
            fontSize = MeeshyFontSize.small,
            modifier = Modifier.alpha(if (chip.isTranslatable) 0.45f else 1f),
        )
        Box(
            modifier = Modifier
                .width(barWidth)
                .height(2.dp)
                .clip(RoundedCornerShape(1.dp))
                .background(bar),
        )
    }
}

private val FLAG_BAR_WIDTH = 12.dp
