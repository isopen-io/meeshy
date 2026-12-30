package me.meeshy.app.contacts

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.SemanticsNodeInteraction
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.getUnclippedBoundsInRoot
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.unit.dp
import com.google.common.truth.Truth.assertThat
import com.google.common.truth.Truth.assertWithMessage
import kotlin.math.abs
import kotlin.math.sqrt
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.app.contacts.circles.LocationMapRailEntry
import me.meeshy.app.contacts.circles.LocationMapRailHandle
import me.meeshy.app.contacts.circles.LocationMotionBadgeTestTag
import me.meeshy.app.contacts.circles.MapPeopleRail
import me.meeshy.app.contacts.circles.MapRailHandle
import me.meeshy.app.contacts.circles.OwnMapFace
import me.meeshy.app.contacts.circles.OwnPin
import me.meeshy.app.contacts.circles.OwnPinBattery
import me.meeshy.app.contacts.circles.PeopleSpokenInputs
import me.meeshy.app.contacts.circles.PinFace
import me.meeshy.app.contacts.circles.RailActions
import me.meeshy.app.contacts.circles.pinStampDrop
import me.meeshy.sdk.model.ServedProfileDecor
import me.meeshy.sdk.model.ServedProfileDecorItem
import me.meeshy.sdk.model.appearance.AvatarRingDesign
import me.meeshy.sdk.model.appearance.AvatarRingStroke
import me.meeshy.sdk.model.appearance.RingStrokeStyle
import me.meeshy.sdk.model.avatar.AvatarBadgeLayout
import me.meeshy.sdk.model.avatar.AvatarCircleLevels
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.friend.ConnectAction
import me.meeshy.sdk.model.friend.FriendSuggestion
import me.meeshy.sdk.model.battery.BatteryReading
import me.meeshy.sdk.model.location.GeoPoint
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.model.relation.SharedLocationEndedPin
import me.meeshy.sdk.model.relation.SharedLocationMotion
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.model.relation.SharedLocationPrecision
import me.meeshy.sdk.net.api.UserSearchResult
import me.meeshy.sdk.relation.AvatarCircleStore
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.appearance.AvatarRingResolver
import me.meeshy.ui.appearance.LocalAvatarRingResolver
import me.meeshy.ui.component.avatar.AvatarCircleBadgeTestTag
import me.meeshy.ui.component.avatar.LocalAvatarCircleStore
import me.meeshy.ui.component.avatar.LocalSocialChrome
import me.meeshy.ui.component.avatar.SocialChromeEnvironment
import me.meeshy.ui.component.kit.MeeshyMapPin
import me.meeshy.ui.component.kit.MeeshyMapPinRecipe
import me.meeshy.ui.theme.MeeshySpacing
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * #20532 — sous un contour, la pastille de cercle et l'humeur sortent de l'avatar : ni le rail de la carte, ni sa poignée,
 * ni la ligne de verre d'une suggestion ne les rognent.
 *
 * À `xxxhdpi` : Robolectric donne 35 px à toute ligne de texte, donc 9 dp ici ; à `mdpi`, les rangées seraient plus hautes
 * que sur un téléphone et la découpe ne toucherait plus rien.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w480dp-h900dp-xxxhdpi")
class AvatarBadgesClearOfHostsTest {

    @get:Rule
    val compose = createComposeRule()

    private class FixedStore(levels: Map<String, RelationLevel>) : AvatarCircleStore {
        override val levels: StateFlow<AvatarCircleLevels> = MutableStateFlow(AvatarCircleLevels(levels))
    }

    private val served = ServedProfileDecorItem(pack = "contours", item = "anneau")
    private val ring = AvatarRingDesign(
        key = "anneau",
        stroke = AvatarRingStroke(style = RingStrokeStyle.entries.first(), width = 0.04, colors = listOf("#FF0000")),
    )
    private val pin = SharedLocationPin(
        userId = "u1",
        point = GeoPoint(48.85, 2.36),
        radiusMeters = 0.0,
        precision = SharedLocationPrecision.EXACT,
        circle = null,
        name = "Léo",
        initials = "L",
        deadlineMillis = Long.MAX_VALUE,
        ring = served,
    )
    private val handlers = RailActions(onMe = {}, onPerson = {}, onReask = {}, offersReask = { true })

    private fun show(moodEmoji: String? = null, host: @Composable () -> Unit) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(
                    LocalReduceMotion provides true,
                    LocalAvatarCircleStore provides FixedStore(mapOf("u1" to RelationLevel.CLOSE)),
                    LocalSocialChrome provides SocialChromeEnvironment(moodEmoji = { moodEmoji }),
                    LocalAvatarRingResolver provides AvatarRingResolver { worn -> ring.takeIf { worn != null } },
                ) { Box(Modifier.padding(48.dp)) { host() } }
            }
        }
        compose.waitForIdle()
    }

    /** Une liste laisse passer 30 dp en travers de son axe, mais ses bornes MESURÉES s'arrêtent à elle : d'où un demi-dp. */
    private fun SemanticsNodeInteraction.assertWhole() {
        val shown = getBoundsInRoot()
        val whole = getUnclippedBoundsInRoot()

        assertThat((whole.right - whole.left).value).isGreaterThan(0f)
        listOf(shown.left to whole.left, shown.top to whole.top, shown.right to whole.right, shown.bottom to whole.bottom)
            .forEach { (seen, real) -> assertWithMessage("$shown au lieu de $whole").that(seen.value).isWithin(0.5f).of(real.value) }
    }

    private fun assertBadgesAreWhole() {
        compose.onNodeWithTag(AvatarCircleBadgeTestTag, useUnmergedTree = true).assertWhole()
        compose.onNodeWithText("🔥", useUnmergedTree = true).assertWhole()
    }

    @Composable
    private fun Rail(isEnded: Boolean = false, isSelected: Boolean = false) = MapPeopleRail(
        entries = listOf(LocationMapRailEntry("u1", isMe = false, isSelected = isSelected, isEnded = isEnded)),
        pins = listOf(pin),
        ended = listOf(SharedLocationEndedPin("u1", "Léo", "L", avatarUrl = null, ring = served, circle = null, endedAtMillis = 0L)),
        asked = emptySet(),
        spoken = PeopleSpokenInputs(),
        actions = handlers,
    )

    @Test
    fun `le rail de la carte ne rogne pas les badges de sa derniere personne`() {
        show(moodEmoji = "🔥") { Rail(isSelected = true) }
        assertBadgesAreWhole()
    }

    @Test
    fun `un partage fini s'estompe sans rogner ses badges`() {
        show(moodEmoji = "🔥") { Rail(isEnded = true) }
        assertBadgesAreWhole()
    }

    @Test
    fun `la poignee du rail ne rogne pas les badges de la premiere personne`() {
        show(moodEmoji = "🔥") { MapRailHandle(LocationMapRailHandle("u1", others = 2), listOf(pin), onExpand = {}) }
        assertBadgesAreWhole()
    }

    /** Pose une suggestion et rend la hauteur de sa ligne, que l'avatar fixe. */
    private fun suggestionHeight(worn: ServedProfileDecorItem?): Float {
        show {
            FriendsContent(
                requests = RequestsUiState(),
                discover = DiscoverUiState(
                    rows = listOf(
                        DiscoverRow(
                            user = UserSearchResult(id = "u1", username = "leo"),
                            connect = ConnectAction.Connect,
                            suggestion = FriendSuggestion(id = "u1", username = "leo", profileDecor = ServedProfileDecor(avatarRing = worn)),
                        ),
                    ),
                    isShowingSuggestions = true,
                ),
                inviteOpen = false,
                actions = FriendsTabActions(),
                friends = emptyList(),
            )
        }
        val row = compose.onNode(hasClickAction() and hasText("leo", substring = true)).getUnclippedBoundsInRoot()
        return (row.bottom - row.top).value
    }

    @Test
    fun `le verre d'une suggestion laisse la place des badges d'un avatar a contour`() {
        val avatar = AvatarContext.UserListItem.size.toFloat()
        val glassMargin = MeeshySpacing.xs.value
        val room = (suggestionHeight(served) - avatar) / 2f + glassMargin

        compose.onNodeWithTag(AvatarCircleBadgeTestTag, useUnmergedTree = true).assertWhole()
        assertThat(room).isAtLeast(AvatarBadgeLayout(avatar, outerRadius = avatar / 2f).spill - 0.5f)
    }

    @Test
    fun `une suggestion sans contour ne reserve rien`() {
        assertThat(suggestionBadgeRoom(null).value).isEqualTo(0f)
        assertThat(suggestionBadgeRoom(ring).value).isGreaterThan(0f)
    }

    @Test
    fun `le mouvement d'une epingle tient en haut cote fin, entier, loin de la pastille de cercle`() {
        show(moodEmoji = "🔥") {
            MeeshyMapPin(label = "Léo", dress = { PinFace(pin, 42, onPress = {}, motion = SharedLocationMotion.WALKING) }) {}
        }
        val motion = compose.onNodeWithTag(LocationMotionBadgeTestTag, useUnmergedTree = true)
        motion.assertWhole()
        assertBadgesAreWhole()

        val moving = motion.getUnclippedBoundsInRoot()
        val mood = compose.onNodeWithText("🔥", useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat(moving.bottom.value).isAtMost(mood.top.value)
    }

    private val me = OwnMapFace(userId = "me1", name = "Moi", avatarUrl = null, moodEmoji = "🔥", ring = served)

    @Composable
    private fun MyPin(face: OwnMapFace) =
        OwnPin(face, OwnPinBattery.of(BatteryReading(42, charging = false, lowPower = false)), isLive = false, isSelected = false, onOpen = {})

    @Test
    fun `mon epingle porte mon contour, ma batterie descend sous mon humeur (#26878)`() {
        show { MyPin(me) }

        val mood = compose.onNodeWithText("🔥", useUnmergedTree = true)
        mood.assertWhole()
        val face = MeeshyMapPinRecipe.faceDp(isSelected = false)
        val pin = compose.onNodeWithContentDescription("My position", substring = true).getUnclippedBoundsInRoot()
        val glyph = mood.getUnclippedBoundsInRoot()
        val badge = AvatarBadgeLayout(face).mood
        val fromFace = abs((glyph.left + glyph.right).value - (pin.left + pin.right).value) / 2f * sqrt(2f)
        assertThat(fromFace).isAtLeast(face / 2f + badge.width / 2f - 0.5f)

        val battery = compose.onNodeWithContentDescription("My battery", substring = true, useUnmergedTree = true).getUnclippedBoundsInRoot()
        assertThat(battery.top.value - BATTERY_INSET).isAtLeast((glyph.top + glyph.bottom).value / 2f + badge.height / 2f - 0.5f)
    }

    @Test
    fun `sans contour, ma batterie garde sa place`() {
        show { MyPin(me.copy(ring = null)) }

        val battery = compose.onNodeWithContentDescription("My battery", substring = true, useUnmergedTree = true).getUnclippedBoundsInRoot()
        val pin = compose.onNodeWithContentDescription("My position", substring = true).getUnclippedBoundsInRoot()
        assertThat((battery.bottom - pin.bottom).value).isWithin(0.5f).of(BATTERY_DROP - BATTERY_INSET)
    }

    @Test
    fun `l'age d'une epingle descend sous les badges d'un contour, et ne bouge pas sans lui`() {
        assertThat(pinStampDrop(null, 42.dp)).isEqualTo(pinStampDrop(null, 50.dp))
        assertThat(pinStampDrop(ring, 42.dp).value).isGreaterThan(pinStampDrop(null, 42.dp).value)
    }

    private companion object {
        /** La batterie descend de 22 dp sous l'épingle ; sa voix se lit à l'intérieur de son retrait vertical de 2 dp. */
        const val BATTERY_DROP = 22f
        const val BATTERY_INSET = 2f
    }
}
