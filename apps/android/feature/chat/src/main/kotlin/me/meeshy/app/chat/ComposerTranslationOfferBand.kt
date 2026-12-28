package me.meeshy.app.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.drop
import me.meeshy.app.chat.ChatTranslationVisit.Gesture
import me.meeshy.feature.chat.R
import me.meeshy.sdk.translation.ConversationTranslationOffer
import me.meeshy.sdk.translation.TranslationSheetLaw
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.component.kit.MeeshyButton
import me.meeshy.ui.component.kit.MeeshyButtonKind
import me.meeshy.ui.component.kit.MeeshyButtonSize
import me.meeshy.ui.component.kit.translationSettingText
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import me.meeshy.ui.R as UiR

/**
 * L'offre que la barre doit montrer. Elle dit aussi à la visite si une bande est là pour la montrer ([isBandOnScreen]), et
 * ce qui la retire : écrire.
 */
@Composable
internal fun rememberTranslationOffer(text: String, isBandOnScreen: Boolean): ConversationTranslationOffer {
    val visit = LocalChatTranslationVisit.current ?: return ConversationTranslationOffer.None
    val offer by visit.offer.collectAsState()
    val written by rememberUpdatedState(text)
    DisposableEffect(visit, isBandOnScreen) {
        visit.placeIs(onScreen = isBandOnScreen)
        onDispose { visit.placeIs(onScreen = false) }
    }
    LaunchedEffect(visit) { snapshotFlow { written }.drop(1).collect { visit.tell(Gesture.TYPED) } }
    return if (isBandOnScreen) offer else ConversationTranslationOffer.None
}

/**
 * **L'offre de tout traduire, dans la bande au-dessus du champ (#26427)** : « Toujours traduire cette conversation ·
 * Activer », puis cinq secondes de « Cette conversation est traduite · Annuler ». La phrase est celle de la feuille : le
 * même réglage a le même nom. Chacune s'annonce une fois à TalkBack. En très grand texte, le verbe passe sous la phrase.
 * Jumeau iOS du même nom.
 */
@Composable
internal fun ComposerTranslationOfferBand(offer: ConversationTranslationOffer, accentColor: Color) {
    val visit = LocalChatTranslationVisit.current ?: return
    val isConfirmation = offer is ConversationTranslationOffer.Confirmation
    val sentence = if (isConfirmation) {
        stringResource(R.string.conversation_translation_offer_active)
    } else {
        translationSettingText(TranslationSheetLaw.Setting.Conversation(isOn = false, writes = "translated"))
    }
    val view = LocalView.current
    val viewAnnouncer = remember(view) { AccessibilityAnnouncer.forView(view) }
    val announcer = LocalComposerAnnouncer.current ?: viewAnnouncer
    LaunchedEffect(sentence) { if (visit.takesAnnouncement()) announcer.announce(sentence) }

    val modifier = Modifier.fillMaxWidth()
        .padding(start = MeeshySpacing.md, end = MeeshySpacing.xs, top = MeeshySpacing.xs)
        .testTag(COMPOSER_TRANSLATION_OFFER_TAG)
    val gestures: @Composable () -> Unit = { OfferGestures(visit, isConfirmation, sentence, accentColor) }
    if (LocalDensity.current.fontScale >= STACKED_FONT_SCALE) {
        Column(modifier, Arrangement.spacedBy(MeeshySpacing.xs)) {
            OfferSentence(isConfirmation, sentence, Modifier.fillMaxWidth())
            gestures()
        }
    } else {
        Row(modifier, Arrangement.spacedBy(MeeshySpacing.sm), Alignment.CenterVertically) {
            OfferSentence(isConfirmation, sentence, Modifier.weight(1f))
            gestures()
        }
    }
}

@Composable
private fun OfferSentence(isConfirmation: Boolean, sentence: String, modifier: Modifier) {
    val tokens = MeeshyTheme.tokens
    Row(modifier, Arrangement.spacedBy(MeeshySpacing.sm), Alignment.CenterVertically) {
        Icon(
            if (isConfirmation) MeeshyIcons.Check else MeeshyIcons.Translate,
            contentDescription = null,
            tint = tokens.textSecondary,
            modifier = Modifier.size(18.dp),
        )
        Text(sentence, color = tokens.textPrimary, fontSize = 15.sp, fontWeight = FontWeight.Medium)
    }
}

/** Atteint sans avoir entendu la phrase, le verbe dit de quoi il parle. */
@Composable
private fun OfferGestures(visit: ChatTranslationVisit, isConfirmation: Boolean, sentence: String, accentColor: Color) {
    val verb = stringResource(
        if (isConfirmation) R.string.conversation_translation_offer_undo else R.string.conversation_translation_offer_activate,
    )
    Row(verticalAlignment = Alignment.CenterVertically) {
        MeeshyButton(
            title = verb,
            onClick = { visit.tell(if (isConfirmation) Gesture.UNDO else Gesture.ACTIVATE) },
            modifier = Modifier.semantics { contentDescription = "$verb, $sentence" }.testTag(COMPOSER_TRANSLATION_OFFER_VERB_TAG),
            kind = if (isConfirmation) MeeshyButtonKind.Text else MeeshyButtonKind.Accent,
            size = MeeshyButtonSize.S44,
            tint = accentColor.takeUnless { isConfirmation },
        )
        if (!isConfirmation) {
            IconButton(onClick = { visit.tell(Gesture.CLOSED) }) {
                Icon(MeeshyIcons.Close, contentDescription = stringResource(UiR.string.common_close), tint = MeeshyTheme.tokens.textSecondary, modifier = Modifier.size(18.dp))
            }
        }
    }
}

internal const val COMPOSER_TRANSLATION_OFFER_TAG: String = "composer-translation-offer"
internal const val COMPOSER_TRANSLATION_OFFER_VERB_TAG: String = "composer-translation-offer-verb"
private const val STACKED_FONT_SCALE = 1.5f
