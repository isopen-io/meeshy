package me.meeshy.app.chat

import me.meeshy.sdk.model.EndToEndSeal
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import java.util.Locale
import me.meeshy.sdk.link.LinkPreviewParser
import me.meeshy.sdk.model.link.MessageLinkEmbed
import me.meeshy.ui.component.contentcard.ContentLinkCard
import me.meeshy.ui.component.contentcard.LocalContentLinkCards
import me.meeshy.ui.R
import me.meeshy.ui.component.bubble.BubbleAccessibilityStrings
import me.meeshy.ui.component.bubble.BubbleSourceA11yStrings
import me.meeshy.ui.component.bubble.BubbleCallbacks
import me.meeshy.ui.component.bubble.BubbleContent
import me.meeshy.ui.component.bubble.BubbleDeliveryA11yStrings
import me.meeshy.ui.component.bubble.MessageBubble
import me.meeshy.ui.component.bubble.MessageBubbleAccessibilityLabel

/**
 * La bulle mise en avant par la surcouche d'appui long (iOS : la cellule du fil, dans l'aperçu de `MessageOverlayMenu`).
 * [MessageOverlaySurface] la pose à la place de sa cellule et la réduit si elle ne tient pas. Seul son son se touche
 * ([LocalOverlayHeroAudio], #22515) : le menu ne répète pas le lecteur, comme sur iOS.
 */
@Composable
internal fun MessageOverlayHeroBubble(content: BubbleContent, accentColor: Color) {
    val audio = LocalOverlayHeroAudio.current
    // Un réel, un post ou une story partagé garde sa CARTE dans la bulle mise en avant, comme dans le fil (#22590).
    val contentCards = LocalContentLinkCards.current
    val linkExposure = content.linkExposure()
    val cardEmbed = remember(content.text, linkExposure, contentCards) {
        MessageLinkEmbed.choose(
            urls = LinkPreviewParser.urls(content.text),
            exposure = linkExposure,
            conversationWebOrigin = null,
            showsContentCards = contentCards != null,
        ) as? MessageLinkEmbed.ContentCard
    }
    val shown = remember(content, cardEmbed) {
        cardEmbed?.let { content.copy(text = it.shownText(content.text)) } ?: content
    }
    MessageBubble(
        content = shown,
        outgoingColor = accentColor,
        callbacks = audio?.callbacks ?: BubbleCallbacks.None,
        audioPlayback = audio?.playback,
        accessibilityLabel = rememberBubbleAccessibilityLabel(content),
        bodyAccessory = if (cardEmbed == null || contentCards == null) {
            null
        } else {
            { ContentLinkCard(target = cardEmbed.target, cards = contentCards, accent = accentColor) }
        },
    )
}

/**
 * Resolves the localized [BubbleAccessibilityStrings] and composes the single spoken label for
 * [content] via the pure [MessageBubbleAccessibilityLabel]. Safe here because the hero is
 * non-interactive; the interactive list bubble never passes an accessibility label. No time text
 * is supplied — the bubble shows no clock in its meta row.
 */
@Composable
private fun rememberBubbleAccessibilityLabel(content: BubbleContent): String {
    val strings = BubbleAccessibilityStrings(
        unknownSender = stringResource(R.string.bubble_a11y_unknown_sender),
        deleted = stringResource(R.string.bubble_message_deleted),
        replyToAuthor = stringResource(R.string.bubble_a11y_reply_to),
        replyToExcerpt = stringResource(R.string.bubble_a11y_reply_to_excerpt),
        replyToYou = stringResource(R.string.a11y_message_reply_to_you),
        images = pluralStringResource(R.plurals.bubble_a11y_images, content.images.size, content.images.size),
        videos = stringResource(R.string.a11y_message_videos),
        audios = pluralStringResource(R.plurals.bubble_a11y_audios, content.audios.size, content.audios.size),
        location = stringResource(R.string.bubble_a11y_location),
        file = stringResource(R.string.bubble_a11y_file),
        contactCard = stringResource(R.string.a11y_message_contact_card),
        contactCardAccount = stringResource(R.string.a11y_message_contact_card_account),
        viewOnceSealed = stringResource(R.string.a11y_message_view_once_sealed),
        viewOnce = stringResource(R.string.a11y_message_view_once),
        blurred = stringResource(R.string.a11y_message_blurred),
        edited = stringResource(R.string.bubble_edited),
        pinned = stringResource(R.string.bubble_meta_pinned_a11y),
        forwarded = stringResource(R.string.bubble_forwarded),
        forwardedFromGroup = stringResource(R.string.bubble_forwarded_from),
        forwardedFromPerson = stringResource(R.string.bubble_forwarded_from_person),
        ephemeral = stringResource(R.string.bubble_a11y_ephemeral),
        reactions = stringResource(R.string.bubble_a11y_reactions),
        delivery = BubbleDeliveryA11yStrings(
            sending = stringResource(R.string.bubble_status_pending),
            slow = stringResource(R.string.a11y_delivery_slow),
            queued = stringResource(R.string.bubble_status_queued),
            sent = stringResource(R.string.bubble_status_sent),
            delivered = stringResource(R.string.bubble_status_delivered),
            read = stringResource(R.string.bubble_status_read),
            failed = stringResource(R.string.bubble_status_failed),
        ),
        endToEndSealed = stringResource(R.string.bubble_message_end_to_end),
        endToEndSeals = mapOf(
            EndToEndSeal.UNREADABLE to stringResource(R.string.bubble_message_end_to_end_unreadable),
            EndToEndSeal.UPDATE_REQUIRED to stringResource(R.string.bubble_message_end_to_end_update),
            EndToEndSeal.OTHER_DEVICE to stringResource(R.string.bubble_message_end_to_end_other_device),
        ),
        anonymousSender = stringResource(R.string.focal_row_anonymousSender),
        sources = BubbleSourceA11yStrings(
            system = stringResource(R.string.a11y_message_source_system),
            ads = stringResource(R.string.a11y_message_source_ads),
            app = stringResource(R.string.a11y_message_source_app),
            agent = stringResource(R.string.a11y_message_source_agent),
            authority = stringResource(R.string.a11y_message_source_authority),
        ),
    )
    val locale: Locale = LocalConfiguration.current.locales[0]
    return remember(content, strings, locale) {
        MessageBubbleAccessibilityLabel.compose(content, strings, locale)
    }
}
