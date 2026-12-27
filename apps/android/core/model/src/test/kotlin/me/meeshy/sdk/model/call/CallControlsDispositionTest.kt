package me.meeshy.sdk.model.call

import com.google.common.truth.Truth.assertThat
import kotlin.math.abs
import org.junit.Test

/**
 * #17327 — où se rangent les actions que le (…) déploie, selon le nombre de participants. Miroir de iOS
 * `CallControlsDispositionTests` : À DEUX, deux rails sur les bords (« mon image » au début, « l'appel » à la fin, la
 * pilule ne grandit pas) ; À PLUSIEURS, deux rangées légendées DANS la pilule (aucun rail par-dessus la grille). Le
 * passage de deux à trois en cours d'appel change la forme, jamais l'état du (…).
 */
class CallControlsDispositionTest {

    private fun actions(isVideoEnabled: Boolean = true) = CallActionSet.resolve(
        CallActionContext(
            isDesktop = false,
            isVideoEnabled = isVideoEnabled,
            hasSelectableCameras = false,
            isConnected = true,
            mayRecord = true,
        ),
    )

    private fun families(rows: List<CallActionFamilyRow>) = rows.map { it.family }

    @Test
    fun `a duo is on rails`() {
        assertThat(CallControlsDisposition.resolve(participantCount = 2)).isEqualTo(CallControlsDisposition.Rails)
    }

    @Test
    fun `alone while waiting is on rails`() {
        assertThat(CallControlsDisposition.resolve(participantCount = 1)).isEqualTo(CallControlsDisposition.Rails)
    }

    @Test
    fun `three or more is on rows`() {
        assertThat(CallControlsDisposition.resolve(participantCount = 3)).isEqualTo(CallControlsDisposition.Rows)
        assertThat(CallControlsDisposition.resolve(participantCount = 8)).isEqualTo(CallControlsDisposition.Rows)
    }

    @Test
    fun `a group grid on screen is on rows whatever the count`() {
        assertThat(CallControlsDisposition.resolve(participantCount = 2, showsGroupGrid = true))
            .isEqualTo(CallControlsDisposition.Rows)
    }

    @Test
    fun `rails with the menu open are one per family, my image then the call`() {
        val rows = CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Menu)
        assertThat(families(rows)).containsExactly(CallActionFamily.MyImage, CallActionFamily.TheCall).inOrder()
    }

    @Test
    fun `rails with the menu closed or a mode on screen leave no rail`() {
        assertThat(CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Idle)).isEmpty()
        assertThat(CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Mode(CallScreenMode.Effects))).isEmpty()
    }

    @Test
    fun `an option drawn in the pill hides the rails`() {
        assertThat(CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Panel(CallScreenPanel.React))).isEmpty()
        assertThat(CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Panel(CallScreenPanel.Record))).isEmpty()
    }

    @Test
    fun `the journal drawn in the pill hides the rails and the stowed journal brings them back`() {
        assertThat(CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Panel(CallScreenPanel.Journal))).isEmpty()
        assertThat(CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.MenuOverJournal)).hasSize(2)
    }

    @Test
    fun `a sheet panel keeps the rails`() {
        assertThat(CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Panel(CallScreenPanel.People))).hasSize(2)
    }

    @Test
    fun `camera off, my image keeps only the camera and the screen`() {
        val mine = CallControlsDisposition.Rails.railRows(actions(isVideoEnabled = false), CallScreenLayer.Menu)
            .first { it.family == CallActionFamily.MyImage }
        assertThat(mine.actions).containsExactly(CallAction.Camera, CallAction.ScreenShare).inOrder()
    }

    @Test
    fun `camera on, my image is camera, flip, effects, screen`() {
        val mine = CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Menu)
            .first { it.family == CallActionFamily.MyImage }
        assertThat(mine.actions).containsExactly(
            CallAction.Camera, CallAction.FlipCamera, CallAction.Effects, CallAction.ScreenShare,
        ).inOrder()
    }

    @Test
    fun `the call is captions, record, add, react, capture`() {
        val call = CallControlsDisposition.Rails.railRows(actions(), CallScreenLayer.Menu)
            .first { it.family == CallActionFamily.TheCall }
        assertThat(call.actions).containsExactly(
            CallAction.Captions, CallAction.Recording, CallAction.AddPeople,
            CallAction.React, CallAction.Capture,
        ).inOrder()
    }

    @Test
    fun `my image leads and the call trails`() {
        assertThat(CallActionFamily.MyImage.railSide).isEqualTo(CallRailSide.Leading)
        assertThat(CallActionFamily.TheCall.railSide).isEqualTo(CallRailSide.Trailing)
    }

    @Test
    fun `rows with the menu open unfold the two labelled rows in the pill`() {
        val rows = CallControlsDisposition.Rows.pillRows(actions(), CallScreenLayer.Menu)
        assertThat(families(rows)).containsExactly(CallActionFamily.MyImage, CallActionFamily.TheCall).inOrder()
        assertThat(CallControlsDisposition.Rows.unfoldsPill(CallScreenLayer.Menu)).isTrue()
    }

    @Test
    fun `rows never draw a rail over the grid`() {
        listOf(
            CallScreenLayer.Idle,
            CallScreenLayer.Menu,
            CallScreenLayer.MenuOverJournal,
            CallScreenLayer.Panel(CallScreenPanel.Journal),
            CallScreenLayer.Panel(CallScreenPanel.React),
            CallScreenLayer.Mode(CallScreenMode.Montage),
        ).forEach { assertThat(CallControlsDisposition.Rows.railRows(actions(), it)).isEmpty() }
    }

    @Test
    fun `rails never unfold the rows of the pill`() {
        listOf(
            CallScreenLayer.Idle,
            CallScreenLayer.Menu,
            CallScreenLayer.Panel(CallScreenPanel.Journal),
            CallScreenLayer.Panel(CallScreenPanel.People),
        ).forEach { assertThat(CallControlsDisposition.Rails.pillRows(actions(), it)).isEmpty() }
    }

    @Test
    fun `on rails the open menu does not make the pill grow`() {
        assertThat(CallControlsDisposition.Rails.unfoldsPill(CallScreenLayer.Menu)).isFalse()
        assertThat(CallControlsDisposition.Rails.unfoldsPill(CallScreenLayer.Idle)).isFalse()
    }

    @Test
    fun `an option drawn in the pill grows it in both dispositions`() {
        assertThat(CallControlsDisposition.Rails.unfoldsPill(CallScreenLayer.Panel(CallScreenPanel.Journal))).isTrue()
        assertThat(CallControlsDisposition.Rows.unfoldsPill(CallScreenLayer.Panel(CallScreenPanel.Journal))).isTrue()
        assertThat(CallControlsDisposition.Rails.unfoldsPill(CallScreenLayer.Panel(CallScreenPanel.React))).isTrue()
        assertThat(CallControlsDisposition.Rows.unfoldsPill(CallScreenLayer.Panel(CallScreenPanel.Record))).isTrue()
    }

    @Test
    fun `from two to three the open menu stays open and changes shape`() {
        val layer = CallScreenLayer.Idle.togglingMenu()
        val set = actions()
        val duo = CallControlsDisposition.resolve(participantCount = 2)
        val group = CallControlsDisposition.resolve(participantCount = 3)

        assertThat(families(duo.railRows(set, layer))).containsExactly(CallActionFamily.MyImage, CallActionFamily.TheCall).inOrder()
        assertThat(duo.pillRows(set, layer)).isEmpty()
        assertThat(families(group.pillRows(set, layer))).containsExactly(CallActionFamily.MyImage, CallActionFamily.TheCall).inOrder()
        assertThat(group.railRows(set, layer)).isEmpty()
        assertThat(layer.reconciled(set)).isEqualTo(CallScreenLayer.Menu)
    }

    @Test
    fun `from three to two a closed menu stays closed`() {
        val set = actions()
        assertThat(CallControlsDisposition.Rows.pillRows(set, CallScreenLayer.Idle)).isEmpty()
        assertThat(CallControlsDisposition.Rails.railRows(set, CallScreenLayer.Idle)).isEmpty()
    }

    @Test
    fun `every action appears exactly once in either disposition`() {
        val set = actions()
        val onRails = CallControlsDisposition.Rails.railRows(set, CallScreenLayer.Menu).flatMap { it.actions }
        val inRows = CallControlsDisposition.Rows.pillRows(set, CallScreenLayer.Menu).flatMap { it.actions }
        assertThat(onRails).containsExactlyElementsIn(inRows).inOrder()
        assertThat(onRails.toSet()).hasSize(onRails.size)
    }

    @Test
    fun `#24248 the duo's open menu captions the base row, as the group's does, never at rest nor under an option`() {
        assertThat(CallControlsDisposition.Rails.captionsBaseRow(CallScreenLayer.Menu)).isTrue()
        assertThat(CallControlsDisposition.Rails.captionsBaseRow(CallScreenLayer.MenuOverJournal)).isTrue()
        assertThat(CallControlsDisposition.Rows.captionsBaseRow(CallScreenLayer.Menu)).isTrue()
        assertThat(CallControlsDisposition.Rails.captionsBaseRow(CallScreenLayer.Idle)).isFalse()
        assertThat(CallControlsDisposition.Rows.captionsBaseRow(CallScreenLayer.Idle)).isFalse()
        assertThat(CallControlsDisposition.Rails.captionsBaseRow(CallScreenLayer.Panel(CallScreenPanel.Record))).isFalse()
        assertThat(CallControlsDisposition.Rails.captionsBaseRow(CallScreenLayer.Panel(CallScreenPanel.Journal))).isFalse()
    }

    @Test
    fun `#24248 a captioned rail cell is 64 dp, grows with the font up to one and a half times, and the rail follows`() {
        assertThat(CallRailsLayout.cellWidthDp(fontScale = 1f)).isEqualTo(64f)
        assertThat(CallRailsLayout.cellWidthDp(fontScale = 0.85f)).isEqualTo(64f)
        assertThat(CallRailsLayout.cellWidthDp(fontScale = 1.25f)).isEqualTo(80f)
        assertThat(CallRailsLayout.cellWidthDp(fontScale = 2f)).isEqualTo(96f)
        assertThat(CallRailsLayout.RAIL_WIDTH_DP).isEqualTo(80f)
        assertThat(CallRailsLayout.railWidthDp(fontScale = 2f)).isEqualTo(112f)
    }

    @Test
    fun `#24248 the captioned pill is 88 dp high and grows with the font, and the rails stop above it`() {
        assertThat(CallRailsLayout.pillHeightDp(fontScale = 1f)).isEqualTo(88f)
        assertThat(CallRailsLayout.pillHeightDp(fontScale = 2f)).isEqualTo(104f)
        assertThat(CallRailsLayout.bottomClearance(containerWidthDp = 393f, safeHorizontalDp = 0f, fontScale = 2f))
            .isEqualTo(104f + CallRailsLayout.PILL_GAP_DP)
    }

    @Test
    fun `#24248 in portrait the rails center under my tile at the top, or above it at the foot`() {
        fun bounds(tile: CallVerticalSpan?, landscape: Boolean = false) =
            CallRailsLayout.bounds(containerHeightDp = 752f, topDp = 56f, bottomDp = 136f, isLandscape = landscape, tile = tile)
        assertThat(bounds(CallVerticalSpan(60f, 200f))).isEqualTo(CallRailBounds(topDp = 208f, bottomDp = 136f))
        assertThat(bounds(CallVerticalSpan(482f, 622f))).isEqualTo(CallRailBounds(topDp = 56f, bottomDp = 278f))
        assertThat(bounds(null)).isEqualTo(CallRailBounds(topDp = 56f, bottomDp = 136f))
        assertThat(bounds(CallVerticalSpan(60f, 200f), landscape = true)).isEqualTo(CallRailBounds(topDp = 56f, bottomDp = 136f))
    }

    @Test
    fun `#24248 a tile that leaves no room for two buttons is not avoided, the rail would have nowhere to go`() {
        val bounds = CallRailsLayout.bounds(containerHeightDp = 420f, topDp = 56f, bottomDp = 136f, isLandscape = false, tile = CallVerticalSpan(60f, 270f))
        assertThat(bounds).isEqualTo(CallRailBounds(topDp = 56f, bottomDp = 136f))
    }

    @Test
    fun `#24248 a caption shrinks to fit its cell and never below seven tenths`() {
        assertThat(CallCaptionFit.scale(naturalWidth = 40f, availableWidth = 64f)).isEqualTo(1f)
        assertThat(CallCaptionFit.scale(naturalWidth = 80f, availableWidth = 64f)).isWithin(0.001f).of(0.8f)
        assertThat(CallCaptionFit.scale(naturalWidth = 200f, availableWidth = 64f)).isEqualTo(CallCaptionFit.MIN_SCALE)
        assertThat(CallCaptionFit.scale(naturalWidth = 0f, availableWidth = 64f)).isEqualTo(1f)
    }

    @Test
    fun `every rail button is a 48 dp target`() {
        assertThat(CallRailsLayout.BUTTON_SIDE_DP).isAtLeast(48f)
    }

    @Test
    fun `in portrait the rails stop above the pill`() {
        assertThat(CallRailsLayout.bottomClearance(containerWidthDp = 393f, safeHorizontalDp = 0f))
            .isEqualTo(CallRailsLayout.PILL_HEIGHT_DP + CallRailsLayout.PILL_GAP_DP)
    }

    @Test
    fun `in landscape the pill fits between the rails which reach the foot of the screen`() {
        assertThat(CallRailsLayout.bottomClearance(containerWidthDp = 844f, safeHorizontalDp = 48f)).isEqualTo(0f)
    }

    @Test
    fun `the leading rail leaves by the left edge and the trailing one by the right edge`() {
        assertThat(CallRailsLayout.slideOffset(CallRailSide.Leading, isRightToLeft = false, safeHorizontalDp = 0f)).isLessThan(0f)
        assertThat(CallRailsLayout.slideOffset(CallRailSide.Trailing, isRightToLeft = false, safeHorizontalDp = 0f)).isGreaterThan(0f)
    }

    @Test
    fun `right to left mirrors the edges`() {
        assertThat(CallRailsLayout.slideOffset(CallRailSide.Leading, isRightToLeft = true, safeHorizontalDp = 0f)).isGreaterThan(0f)
        assertThat(CallRailsLayout.slideOffset(CallRailSide.Trailing, isRightToLeft = true, safeHorizontalDp = 0f)).isLessThan(0f)
    }

    @Test
    fun `the slide clears the rail and the safe area completely`() {
        val travel = abs(CallRailsLayout.slideOffset(CallRailSide.Leading, isRightToLeft = false, safeHorizontalDp = 48f))
        assertThat(travel).isAtLeast(CallRailsLayout.RAIL_WIDTH_DP + CallRailsLayout.EDGE_INSET_DP + 48f)
    }

    @Test
    fun `both rails travel the same distance`() {
        val leading = CallRailsLayout.slideOffset(CallRailSide.Leading, isRightToLeft = false, safeHorizontalDp = 21f)
        val trailing = CallRailsLayout.slideOffset(CallRailSide.Trailing, isRightToLeft = false, safeHorizontalDp = 21f)
        assertThat(abs(leading)).isEqualTo(abs(trailing))
    }
}
