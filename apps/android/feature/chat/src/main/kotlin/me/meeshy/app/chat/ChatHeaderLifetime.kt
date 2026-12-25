package me.meeshy.app.chat

import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.AppLanguage
import me.meeshy.sdk.model.lifetime.MessageLifetimeText
import me.meeshy.ui.component.kit.MeeshyGlass
import me.meeshy.ui.component.kit.MeeshyGlassTone
import me.meeshy.ui.haptics.rememberMeeshyHaptics
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.pressable
import me.meeshy.ui.theme.MeeshyFontSize
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme

/** Ce que l'en-tête dit de la durée de vie des messages (#26334) : la valeur qui se lit, la phrase que TalkBack dit. */
@Immutable
internal data class ChatHeaderLifetime(val value: String, val spoken: String)

/** `null` quand la durée est désactivée : l'en-tête n'en dit alors rien. */
@Composable
internal fun chatHeaderLifetime(seconds: Int?): ChatHeaderLifetime? {
    val language = LocalConfiguration.current.locales[0].language.takeIf(AppLanguage::isShipped) ?: SOURCE_LANGUAGE
    val lasting = seconds?.toLong() ?: return null
    val value = MessageLifetimeText.short(lasting, language) ?: return null
    val full = MessageLifetimeText.full(lasting, language) ?: return null
    return ChatHeaderLifetime(value = value, spoken = stringResource(R.string.chat_header_lifetime, full))
}

/** Une langue que l'application ne livre pas lit les chaînes de `values/`, donc la valeur s'y accorde. */
private const val SOURCE_LANGUAGE = "en"

private val PILL_HEIGHT = 28.dp

/**
 * Le sablier de l'en-tête REPLIÉ (planche #26338, F1) : une pastille du verre voisin, à l'encre du texte, à côté du retour.
 * Il dit la conversation ; la flamme reste au message.
 */
@Composable
internal fun ChatHeaderLifetimePill(lifetime: ChatHeaderLifetime, accentColor: Color, onOpen: () -> Unit) {
    val interaction = remember { MutableInteractionSource() }
    val ink = MeeshyTheme.tokens.textPrimary
    Box(Modifier.pressable().lifetimeDoor(lifetime, interaction, onOpen)) {
        MeeshyGlass(
            shape = RoundedCornerShape(percent = 50),
            tone = MeeshyGlassTone.Theme,
            tint = accentColor.copy(alpha = 0.3f),
            interactionSource = interaction,
        ) {
            LifetimeLine(
                lifetime = lifetime,
                ink = ink,
                glyph = MeeshyIconSize.sm,
                text = MeeshyFontSize.subhead,
                gap = MeeshySpacing.xs,
                modifier = Modifier.heightIn(min = PILL_HEIGHT).padding(start = MeeshySpacing.sm, end = MeeshySpacing.smPlus),
            )
        }
    }
}

/**
 * Le même, sous le nom, quand l'en-tête le montre (F2) : au gabarit de la puce de chiffrement. Sans [onOpen] (un invité
 * n'a pas de réglages), il se lit et ne se touche pas.
 */
@Composable
internal fun ChatHeaderLifetimeChip(lifetime: ChatHeaderLifetime, accentColor: Color, onOpen: (() -> Unit)?) {
    val interaction = remember { MutableInteractionSource() }
    LifetimeLine(
        lifetime = lifetime,
        ink = accentColor,
        glyph = MeeshyIconSize.xxs,
        text = MeeshyFontSize.micro,
        gap = MeeshySpacing.xxs,
        modifier = Modifier.lifetimeDoor(lifetime, interaction, onOpen),
    )
}

@Composable
private fun LifetimeLine(lifetime: ChatHeaderLifetime, ink: Color, glyph: Dp, text: TextUnit, gap: Dp, modifier: Modifier) {
    Row(
        modifier = modifier,
        horizontalArrangement = Arrangement.spacedBy(gap),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(MeeshyIcons.Hourglass, contentDescription = null, tint = ink, modifier = Modifier.size(glyph))
        Text(text = lifetime.value, color = ink, fontSize = text, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

/** Un bouton dont TalkBack dit la phrase ; sans [onOpen], la phrase seule. */
@Composable
private fun Modifier.lifetimeDoor(
    lifetime: ChatHeaderLifetime,
    interaction: MutableInteractionSource,
    onOpen: (() -> Unit)?,
): Modifier {
    if (onOpen == null) return clearAndSetSemantics { contentDescription = lifetime.spoken }
    val haptics = rememberMeeshyHaptics()
    val open: () -> Unit = {
        haptics.light()
        onOpen()
    }
    return clickable(interactionSource = interaction, indication = null, role = Role.Button, onClick = open)
        .clearAndSetSemantics {
            contentDescription = lifetime.spoken
            role = Role.Button
            onClick { open(); true }
        }
}
