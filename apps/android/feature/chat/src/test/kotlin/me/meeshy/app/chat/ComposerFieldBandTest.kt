package me.meeshy.app.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import com.google.common.truth.Truth.assertThat
import me.meeshy.feature.chat.R
import me.meeshy.sdk.composer.ComposerAffordances
import me.meeshy.sdk.composer.SlowModeState
import me.meeshy.sdk.model.EphemeralChoice
import me.meeshy.sdk.model.EphemeralDuration
import me.meeshy.sdk.model.MessageEffectFlags
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.MessageEffectsEditor
import me.meeshy.sdk.model.composer.ComposerProtectionNotice
import me.meeshy.ui.accessibility.AccessibilityAnnouncer
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * La bande unique au-dessus de la barre, dans la barre elle-même (#24430, lois 9 et 12 de
 * `docs/product/barre-de-saisie-vue-finale.md`, jumeaux iOS #22483 et #22489) : la rangée d'emojis ne paraît pas au repos,
 * un mot qui appelle un emoji la pose, une mention en cours la vide, et le détail d'une protection armée paraît trois
 * secondes puis s'en va.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w411dp-h891dp")
class ComposerFieldBandTest {

    @get:Rule
    val compose = createComposeRule()

    private val everything = ComposerAffordances(
        canSendText = true, canSendImages = true, canSendFiles = true, canSendVideos = true,
        canSendAudios = true, canSendLocations = true, canSendLinks = true,
    )

    private fun string(id: Int, vararg args: Any): String = RuntimeEnvironment.getApplication().getString(id, *args)

    @Composable
    private fun Composer(
        draft: String = "",
        effects: MessageEffects = MessageEffects(),
        offersMentions: Boolean = false,
        onDraftChange: (String) -> Unit = {},
        onToggleEffect: (Long) -> Unit = {},
        onSelectEphemeralChoice: (EphemeralChoice?) -> Unit = {},
    ) {
        MeeshyTheme(darkTheme = false) {
            ChatComposer(
                draft = draft, draftRevision = 0, canSend = draft.isNotBlank(), isEditing = false,
                affordances = everything, slowMode = SlowModeState.UNTHROTTLED, replyBanner = null,
                clipboardContent = null, languageCode = "fr", accentColor = Color.Blue,
                onDraftChange = onDraftChange, onPickLanguage = {}, onSend = {}, onCancelEdit = {},
                onCancelReply = {}, onRemoveClipboard = {}, onPickFile = { _, _, _ -> },
                effects = effects, offersMentions = offersMentions,
                onToggleEffect = onToggleEffect, onSelectEphemeralChoice = onSelectEphemeralChoice,
            )
        }
    }

    private fun armed(flag: Long) = MessageEffects(flags = flag)

    @Test
    fun `at rest the band holds no emoji row`() {
        compose.setContent { Composer() }
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
    }

    @Test
    fun `a word that calls an emoji poses the row, and its emoji lands at the caret`() {
        val drafts = mutableListOf<String>()
        compose.setContent { Composer(draft = "Joyeux anniversaire", onDraftChange = { drafts += it }) }

        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertIsDisplayed()
        compose.onNodeWithContentDescription(string(R.string.composer_text_emojis_row)).assertExists()
        compose.onNodeWithContentDescription(string(R.string.composer_text_emojis_insert, "🎂")).performClick()

        assertThat(drafts.last()).isEqualTo("Joyeux anniversaire🎂")
    }

    @Test
    fun `a word that calls nothing leaves the band empty`() {
        compose.setContent { Composer(draft = "xqzw") }
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
    }

    @Test
    fun `a mention being typed empties the band, the host's list of people takes the place`() {
        compose.setContent { Composer(draft = "Joyeux anniversaire @al", offersMentions = true) }
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
    }

    /** iOS `ComposerEphemeralDurationRail` pose la marge de la bande (`ComposerFieldBandEmojiRow.edgeInset`) : « Désactivé » ne bute jamais contre le coin. */
    @Test
    fun `the ephemeral durations keep the band's edge inset, their first chip clear of the rounded corner`() {
        compose.setContent { Composer(effects = armed(MessageEffectFlags.EPHEMERAL)) }
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performClick()
        compose.waitForIdle()

        val rail = compose.onNodeWithTag(EPHEMERAL_RAIL_TAG).getBoundsInRoot()
        val off = compose.onNodeWithTag(EPHEMERAL_OFF_CHIP_TAG).getBoundsInRoot()

        assertThat((off.left - rail.left).value).isWithin(0.5f).of(COMPOSER_BAND_EDGE_INSET.value)
    }

    /** Un hôte sans mentions dans la bande montre SA liste au-dessus de la barre : la bande se vide aussi (iOS #22708). */
    @Test
    fun `a mention being typed empties the band in a host that shows its own list of people`() {
        compose.setContent { Composer(draft = "Joyeux anniversaire @al", offersMentions = false) }
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
    }

    /** La minuterie du détail est une attente réelle : l'horloge avance à la main, comme `HeaderFlameReplayTest`. */
    private fun composeWithEffects(draft: String = ""): MutableState<MessageEffects> {
        val effects = mutableStateOf(MessageEffects())
        compose.mainClock.autoAdvance = false
        compose.setContent { Composer(draft = draft, effects = effects.value) }
        compose.mainClock.advanceTimeBy(FRAME_SETTLE_MILLIS)
        return effects
    }

    private fun serve(effects: MutableState<MessageEffects>, value: MessageEffects) {
        Snapshot.withMutableSnapshot { effects.value = value }
        compose.mainClock.advanceTimeBy(ANIMATION_SETTLE_MILLIS)
    }

    @Test
    fun `arming view once shows its detail for three seconds, then the detail leaves on its own`() {
        val effects = composeWithEffects()

        serve(effects, armed(MessageEffectFlags.VIEW_ONCE))
        compose.onNodeWithText(string(R.string.composer_protection_notice_view_once)).assertIsDisplayed()

        compose.mainClock.advanceTimeBy(ComposerProtectionNotice.DISPLAY_MILLIS + ANIMATION_SETTLE_MILLIS)
        compose.onNodeWithText(string(R.string.composer_protection_notice_view_once)).assertDoesNotExist()
    }

    @Test
    fun `the detail takes the band from the text's emojis while it shows`() {
        val effects = composeWithEffects(draft = "Joyeux anniversaire")
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertIsDisplayed()

        serve(effects, armed(MessageEffectFlags.BLURRED))

        compose.onNodeWithText(string(R.string.composer_protection_notice_blurred)).assertIsDisplayed()
        compose.onNodeWithTag(COMPOSER_EMOJI_RAIL_TAG).assertDoesNotExist()
    }

    @Test
    fun `disarming removes the detail at once, well before its three seconds`() {
        val effects = composeWithEffects()
        serve(effects, armed(MessageEffectFlags.VIEW_ONCE))

        serve(effects, MessageEffects())

        compose.onNodeWithText(string(R.string.composer_protection_notice_view_once)).assertDoesNotExist()
    }

    @Test
    fun `an armed appearance effect says its name`() {
        val effects = composeWithEffects()

        serve(effects, armed(MessageEffectFlags.SHAKE))

        compose.onNodeWithText(string(R.string.composer_effect_notice, string(R.string.chat_effects_panel_shake)))
            .assertIsDisplayed()
    }

    /**
     * La barre telle qu'un hôte la tient : chaque rangée de la baguette change les effets servis. C'est le geste réel —
     * sur Android, une protection s'arme DEPUIS le menu de la baguette, qui occupe la bande et reste ouvert après le choix.
     */
    private fun composeArmingFromTheWand(announcer: AccessibilityAnnouncer? = null): MutableState<MessageEffects> {
        val effects = mutableStateOf(MessageEffects())
        compose.mainClock.autoAdvance = false
        compose.setContent {
            CompositionLocalProvider(LocalComposerAnnouncer provides announcer) {
                Composer(
                    effects = effects.value,
                    onToggleEffect = { flag -> effects.value = MessageEffectsEditor.toggle(effects.value, flag) },
                    onSelectEphemeralChoice = { choice -> effects.value = MessageEffectsEditor.withEphemeralChoice(effects.value, choice) },
                )
            }
        }
        compose.mainClock.advanceTimeBy(FRAME_SETTLE_MILLIS)
        return effects
    }

    private fun tapWand() {
        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performSemanticsAction(SemanticsActions.OnClick)
        compose.mainClock.advanceTimeBy(ANIMATION_SETTLE_MILLIS)
    }

    @Test
    fun `view once armed from the wand shows its detail once the menu closes, then the detail leaves after three seconds`() {
        val effects = composeArmingFromTheWand()
        val detail = string(R.string.composer_protection_notice_view_once)

        tapWand()
        compose.onNodeWithText(string(R.string.chat_effect_view_once)).performSemanticsAction(SemanticsActions.OnClick)
        compose.mainClock.advanceTimeBy(ANIMATION_SETTLE_MILLIS)
        assertThat(effects.value.has(MessageEffectFlags.VIEW_ONCE)).isTrue()

        compose.mainClock.advanceTimeBy(ComposerProtectionNotice.DISPLAY_MILLIS + ANIMATION_SETTLE_MILLIS)
        compose.onNodeWithText(detail).assertDoesNotExist()

        tapWand()
        compose.onNodeWithText(detail).assertIsDisplayed()

        compose.mainClock.advanceTimeBy(ComposerProtectionNotice.DISPLAY_MILLIS + ANIMATION_SETTLE_MILLIS)
        compose.onNodeWithText(detail).assertDoesNotExist()
    }

    @Test
    fun `a duration chosen in the wand shows the ephemeral detail with that duration once the menu closes`() {
        val effects = composeArmingFromTheWand()
        val oneMinute = EphemeralChoice.Duration(EphemeralDuration.ONE_MINUTE)
        val detail = string(R.string.composer_protection_notice_ephemeral, string(R.string.chat_effect_duration_1m))

        tapWand()
        compose.onNodeWithText(string(R.string.composer_wand_ephemeral)).performSemanticsAction(SemanticsActions.OnClick)
        compose.mainClock.advanceTimeBy(ANIMATION_SETTLE_MILLIS)
        compose.onNodeWithTag(ephemeralChoiceChipTag(oneMinute)).performSemanticsAction(SemanticsActions.OnClick)
        compose.mainClock.advanceTimeBy(ANIMATION_SETTLE_MILLIS)
        assertThat(EphemeralChoice.of(effects.value)).isEqualTo(oneMinute)

        compose.mainClock.advanceTimeBy(ComposerProtectionNotice.DISPLAY_MILLIS + ANIMATION_SETTLE_MILLIS)
        tapWand()
        compose.onNodeWithText(detail).assertIsDisplayed()

        compose.mainClock.advanceTimeBy(ComposerProtectionNotice.DISPLAY_MILLIS + ANIMATION_SETTLE_MILLIS)
        compose.onNodeWithText(detail).assertDoesNotExist()
    }

    /** #24537 — fermer la baguette ne relit jamais la page à `null` : le menu sort de la bande, il ne s'y efface pas d'un coup. */
    @Test
    fun `closing the wand keeps its menu drawn while the band lets it out, then it is gone`() {
        composeArmingFromTheWand()
        tapWand()
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertIsDisplayed()

        compose.onNodeWithContentDescription(string(R.string.chat_effects_open)).performSemanticsAction(SemanticsActions.OnClick)
        compose.mainClock.advanceTimeByFrame()
        compose.mainClock.advanceTimeByFrame()
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertExists()

        compose.mainClock.advanceTimeBy(ANIMATION_SETTLE_MILLIS)
        compose.onNodeWithTag(COMPOSER_WAND_MENU_TAG).assertDoesNotExist()
    }

    @Test
    fun `TalkBack hears the armed detail once, at arming, even while the wand's menu holds the band`() {
        val heard = mutableListOf<String>()
        composeArmingFromTheWand(AccessibilityAnnouncer(isScreenReaderActive = { true }, sink = { text, _ -> heard += text }))
        val detail = string(R.string.composer_protection_notice_view_once)

        tapWand()
        compose.onNodeWithText(string(R.string.chat_effect_view_once)).performSemanticsAction(SemanticsActions.OnClick)
        compose.mainClock.advanceTimeBy(ANIMATION_SETTLE_MILLIS)
        assertThat(heard).containsExactly(detail)

        tapWand()
        compose.onNodeWithText(detail).assertIsDisplayed()
        compose.mainClock.advanceTimeBy(ComposerProtectionNotice.DISPLAY_MILLIS + ANIMATION_SETTLE_MILLIS)
        assertThat(heard).containsExactly(detail)
    }

    private companion object {
        const val FRAME_SETTLE_MILLIS = 100L
        const val ANIMATION_SETTLE_MILLIS = 1_000L
    }
}
