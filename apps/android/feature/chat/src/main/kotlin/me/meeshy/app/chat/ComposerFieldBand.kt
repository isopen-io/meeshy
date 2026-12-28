package me.meeshy.app.chat

import android.content.res.Resources
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.ContentTransform
import androidx.compose.animation.SizeTransform
import androidx.compose.animation.core.SpringSpec
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay
import me.meeshy.feature.chat.R
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.accessibility.MotionSpecs
import me.meeshy.sdk.model.composer.ComposerFieldBandOccupant
import me.meeshy.sdk.model.composer.ComposerProtectionNotice
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.rememberPowerSaver
import me.meeshy.ui.component.protection.FlameEyeGlyph
import me.meeshy.ui.icons.MeeshyIcons
import me.meeshy.ui.motion.meeshyReducedFadeIn
import me.meeshy.ui.motion.meeshyReducedFadeOut
import me.meeshy.ui.theme.MeeshyMotion
import me.meeshy.ui.theme.MeeshyMotionRecipe
import me.meeshy.ui.theme.MeeshyMotionToken
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **La bande unique au-dessus de la rangée de saisie** (lois 9, 10 et 12 de `docs/product/barre-de-saisie-vue-finale.md`,
 * #24430 — miroir d'iOS `ComposerFieldBand`). UNE chose l'occupe à la fois, que [occupant] a déjà tranchée : les options
 * de la baguette, puis le détail d'une protection qui vient d'être armée, puis l'offre de tout traduire (#26427), puis les
 * emojis tirés du texte. Ce qui l'occupe
 * entre et sort par le rebond Meeshy, en fondu sous « Réduire les animations » ou l'économie d'énergie.
 *
 * Les emojis du texte gardent leur place pendant la frappe : la liste change, la rangée ne rejoue pas son entrée.
 */
@Composable
internal fun ComposerFieldBand(
    occupant: ComposerFieldBandOccupant,
    notice: ComposerProtectionNotice?,
    accentColor: Color,
    onInsertEmoji: (String) -> Unit,
    onMoreEmojis: () -> Unit,
    onNoticeElapsed: (ComposerProtectionNotice) -> Unit,
    toolOptions: @Composable () -> Unit,
) {
    val still = LocalReduceMotion.current || rememberPowerSaver()
    // Les trois secondes du détail courent quand il OCCUPE la bande, jamais derrière le menu de la baguette qui la tient.
    val shownNotice = notice.takeIf { occupant == ComposerFieldBandOccupant.ProtectionNotice }
    val elapse by rememberUpdatedState(onNoticeElapsed)
    LaunchedEffect(shownNotice) {
        val shown = shownNotice ?: return@LaunchedEffect
        delay(ComposerProtectionNotice.DISPLAY_MILLIS)
        elapse(shown)
    }
    AnimatedContent(
        targetState = BandFrame(occupant, notice),
        contentKey = BandFrame::key,
        transitionSpec = { composerBandTransform(still) },
        label = "composerFieldBand",
    ) { frame ->
        when (val shown = frame.occupant) {
            ComposerFieldBandOccupant.ToolOptions -> toolOptions()
            ComposerFieldBandOccupant.ProtectionNotice -> frame.notice?.let { ComposerProtectionNoticeChip(it, accentColor) }
            is ComposerFieldBandOccupant.TranslationOffer -> ComposerTranslationOfferBand(shown.offer, accentColor)
            is ComposerFieldBandOccupant.TextEmojis -> ComposerEmojiRail(shown.emojis, onInsertEmoji, onMoreEmojis)
            ComposerFieldBandOccupant.Mentions, ComposerFieldBandOccupant.Empty -> Unit
        }
    }
}

/**
 * Le détail armé, tenu par la barre : il paraît quand les effets arment une protection ou un effet, et tout autre
 * changement (désarmer compris) le remplace aussitôt — miroir d'iOS `ComposerProtectionNoticeTimer`. Il part seul
 * [ComposerProtectionNotice.DISPLAY_MILLIS] après avoir OCCUPÉ la bande ([ComposerFieldBand]) : armé depuis le menu de la
 * baguette, qui tient la bande et reste ouvert, il paraît quand le menu se ferme — la séquence iOS « choix, fermeture,
 * détail ». Il n'y a aucun décompte (iOS #24574).
 */
@Stable
internal class ComposerProtectionNoticeState(private var previous: MessageEffects) {
    var notice: ComposerProtectionNotice? by mutableStateOf<ComposerProtectionNotice?>(null)
        private set

    /** Les effets servis ont changé : le détail qu'ils annoncent, ou `null` quand rien ne s'arme. */
    fun served(next: MessageEffects): ComposerProtectionNotice? {
        notice = ComposerProtectionNotice.announcing(previous, next)
        previous = next
        return notice
    }

    /** Le détail [shown] a fait son temps dans la bande ; un détail plus récent, lui, reste. */
    fun elapsed(shown: ComposerProtectionNotice) {
        if (notice == shown) notice = null
    }
}

/**
 * Le détail se DIT à TalkBack au moment où l'on arme, quel que soit l'occupant de la bande (iOS
 * `ComposerProtectionNoticeTimer.show`) : armé depuis le menu de la baguette, il s'entend tout de suite, une fois, et
 * ne se répète pas quand il paraît ensuite.
 */
@Composable
internal fun rememberComposerProtectionNotice(effects: MessageEffects): ComposerProtectionNoticeState {
    val state = remember { ComposerProtectionNoticeState(effects) }
    val resources = LocalContext.current.resources
    val view = LocalView.current
    val viewAnnouncer = remember(view) { AccessibilityAnnouncer.forView(view) }
    val announcer = LocalComposerAnnouncer.current ?: viewAnnouncer
    LaunchedEffect(effects) {
        state.served(effects)?.let { armed -> announcer.announce(composerProtectionNoticeText(resources, armed)) }
    }
    return state
}

/** Qui dit le détail à TalkBack ; `null` : la vue de la barre. Un témoin y pose son oreille. */
internal val LocalComposerAnnouncer = staticCompositionLocalOf<AccessibilityAnnouncer?> { null }

/** Ce que la bande montre, et ce qui en fait un AUTRE occupant : une nouvelle annonce rejoue l'entrée, une frappe non. */
private data class BandFrame(val occupant: ComposerFieldBandOccupant, val notice: ComposerProtectionNotice?) {
    fun key(): Any = when (occupant) {
        is ComposerFieldBandOccupant.TextEmojis -> TextEmojisSlot
        is ComposerFieldBandOccupant.TranslationOffer -> TranslationOfferSlot
        ComposerFieldBandOccupant.ProtectionNotice -> notice ?: occupant
        else -> occupant
    }
}

private object TextEmojisSlot

/** L'offre et sa confirmation tiennent la même place : les mots changent, la bande ne rejoue pas son entrée. */
private object TranslationOfferSlot

/**
 * L'entrée et la sortie de ce qui occupe la bande : le rebond Meeshy, hauteur de la plaque comprise ; sous réduction, le
 * fondu court, et la hauteur suit ce même fondu minuté — aucun ressort (loi 9).
 */
internal fun composerBandTransform(still: Boolean): ContentTransform =
    if (still) {
        ContentTransform(
            targetContentEnter = meeshyReducedFadeIn(),
            initialContentExit = meeshyReducedFadeOut(),
            sizeTransform = SizeTransform(clip = false) { _, _ -> tween(MotionSpecs.REDUCED_FADE_MILLIS) },
        )
    } else {
        ContentTransform(
            targetContentEnter = fadeIn(composerRise()) + slideInVertically(composerRise()) { it / 2 },
            initialContentExit = fadeOut(composerRise()) + slideOutVertically(composerRise()) { it / 2 },
            sizeTransform = SizeTransform(clip = false) { _, _ -> composerRise() },
        )
    }

internal fun <T> composerRise(): SpringSpec<T> = MeeshyMotionRecipe.resolve(MeeshyMotionToken.Rise, reduce = false).let { values ->
    MeeshyMotion.springFor(requireNotNull(values.response), requireNotNull(values.damping))
}

/**
 * Le détail lui-même, dans la teinte de sa protection (l'accent de la conversation pour un effet) — miroir d'iOS
 * `ComposerProtectionNoticeChip`. Il ne s'annonce pas : TalkBack l'a entendu à l'armement ([rememberComposerProtectionNotice]).
 */
@Composable
private fun ComposerProtectionNoticeChip(notice: ComposerProtectionNotice, accentColor: Color) {
    val tint = notice.protection?.let { composerProtectionColor(it, forIcon = true) } ?: accentColor
    val text = composerProtectionNoticeText(LocalContext.current.resources, notice)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = MeeshySpacing.md, end = MeeshySpacing.md, top = MeeshySpacing.xs),
    ) {
        Row(
            modifier = Modifier
                .clip(CircleShape)
                .background(tint.copy(alpha = NOTICE_WASH_ALPHA))
                .semantics(mergeDescendants = true) {}
                .testTag(COMPOSER_PROTECTION_NOTICE_TAG)
                .padding(horizontal = MeeshySpacing.md, vertical = MeeshySpacing.xs),
            horizontalArrangement = Arrangement.spacedBy(MeeshySpacing.xs),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ComposerProtectionNoticeGlyph(notice, tint)
            Text(
                text = text,
                color = tint,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun ComposerProtectionNoticeGlyph(notice: ComposerProtectionNotice, tint: Color) {
    when (notice) {
        is ComposerProtectionNotice.Ephemeral -> if (notice.choice == EphemeralChoice.AfterRead) {
            FlameEyeGlyph(size = 13.dp, tint = tint)
        } else {
            Icon(MeeshyIcons.FlameFilled, contentDescription = null, tint = tint, modifier = Modifier.size(NOTICE_GLYPH))
        }
        ComposerProtectionNotice.ViewOnce -> ViewOnceGlyph(filled = true, color = tint)
        ComposerProtectionNotice.Blurred ->
            Icon(MeeshyIcons.EyeOffFilled, contentDescription = null, tint = tint, modifier = Modifier.size(NOTICE_GLYPH))
        is ComposerProtectionNotice.Effect ->
            Icon(effectIcon(notice.option, checked = true), contentDescription = null, tint = tint, modifier = Modifier.size(NOTICE_GLYPH))
    }
}

/**
 * Le texte du détail (iOS `ComposerProtectionNotice.text`) : « Vue unique armée », « Éphémère armé · 1 h », « Effet armé ·
 * Secousse ». Une seule source pour ce que la puce montre et ce que TalkBack entend.
 */
internal fun composerProtectionNoticeText(resources: Resources, notice: ComposerProtectionNotice): String = when (notice) {
    is ComposerProtectionNotice.Ephemeral -> resources.getString(
        R.string.composer_protection_notice_ephemeral,
        resources.getString(ephemeralChoiceLabelRes(notice.choice)),
    )
    ComposerProtectionNotice.ViewOnce -> resources.getString(R.string.composer_protection_notice_view_once)
    ComposerProtectionNotice.Blurred -> resources.getString(R.string.composer_protection_notice_blurred)
    is ComposerProtectionNotice.Effect ->
        resources.getString(R.string.composer_effect_notice, resources.getString(panelEffectLabel(notice.option)))
}

/** La marge de début et de fin des rangées de la bande (emojis, durées de l'éphémère) dépasse le rayon de la plaque : rien ne bute contre un coin. */
internal val COMPOSER_BAND_EDGE_INSET = MeeshySpacing.xxl + MeeshySpacing.xs

internal const val COMPOSER_PROTECTION_NOTICE_TAG: String = "composer-protection-notice"

private const val NOTICE_WASH_ALPHA = 0.15f
private val NOTICE_GLYPH = 13.dp
