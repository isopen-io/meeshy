package me.meeshy.app.navigation

import com.google.common.truth.Truth.assertThat
import me.meeshy.sdk.model.game.GameAttention
import org.junit.Test

/**
 * Ce que l'echelle deployee doit, et ne doit plus, offrir.
 *
 * La liste est extraite de [rememberMenuLadderItems] (qui est @Composable, donc
 * hors de portee d'un test JVM) pour que la regle soit verifiable. Parite iOS
 * stricte : Communautes a sa place iOS (l'ecran existe), Reels retire (appui long seul).
 * Decouvrir a quitte l'echelle (#21316) : la vue Amis s'ouvre par le bouton Amis des en-tetes.
 */
class MeeshyAppMenuItemsTest {

    @Test
    fun `the ladder offers exactly the six rungs, in order`() {
        assertThat(menuLadderLabelKeys())
            .containsExactly(
                "menu_game",
                "menu_my_links",
                "menu_notifications",
                "tab_calls",
                "menu_communities",
                "menu_settings",
            )
            .inOrder()
    }

    @Test
    fun `settings is always the last rung`() {
        assertThat(menuLadderLabelKeys().last()).isEqualTo("menu_settings")
    }

    @Test
    fun `the ladder no longer offers Reels`() {
        assertThat(menuLadderLabelKeys()).doesNotContain("menu_reels")
    }

    @Test
    fun `the ladder no longer offers a dedicated Messages rung`() {
        assertThat(menuLadderLabelKeys()).doesNotContain("tab_messages")
    }

    @Test
    fun `the ladder no longer offers New Conversation`() {
        assertThat(menuLadderLabelKeys()).doesNotContain("menu_new_conversation")
    }

    @Test
    fun `the ladder gives Communities the rung Contacts held while the screen did not exist`() {
        assertThat(menuLadderLabelKeys()).doesNotContain("menu_contacts")
        assertThat(menuLadderLabelKeys()).contains("menu_communities")
    }

    @Test
    fun `each rung keeps the iOS colour`() {
        assertThat(rootMenuLadderEntries(communitiesAvailable = true).map { it.colorHex })
            .containsExactly("#F97316", "#F8B500", "#FF6B6B", "#6366F1", "#2ECC71", "#64748B")
            .inOrder()
    }

    @Test
    fun `discover left the ladder - the Friends header button owns the pending requests badge (#21316)`() {
        assertThat(menuLadderLabelKeys()).doesNotContain("menu_discover")
        assertThat(RootMenuBadge.entries).containsExactly(RootMenuBadge.UNREAD_NOTIFICATIONS)
    }

    @Test
    fun `only notifications carry a count`() {
        val badges = rootMenuLadderEntries().associateWith { it.badgeCount(unreadNotifications = 4) }
        assertThat(badges[RootMenuLadderEntry.NOTIFICATIONS]).isEqualTo(4)
        assertThat(badges.filterKeys { it != RootMenuLadderEntry.NOTIFICATIONS }.values).containsExactly(0, 0, 0, 0, 0)
    }

    @Test
    fun `a negative counter never shows a badge`() {
        assertThat(RootMenuLadderEntry.NOTIFICATIONS.badgeCount(unreadNotifications = -3)).isEqualTo(0)
    }

    @Test
    fun `communities takes the contacts rung once it exists`() {
        assertThat(rootMenuLadderEntries(communitiesAvailable = true).map { it.labelKey })
            .containsExactly("menu_game", "menu_my_links", "menu_notifications", "tab_calls", "menu_communities", "menu_settings")
            .inOrder()
        assertThat(rootMenuLadderEntries(communitiesAvailable = false)).contains(RootMenuLadderEntry.CONTACTS)
        assertThat(rootMenuLadderEntries(communitiesAvailable = false)).doesNotContain(RootMenuLadderEntry.COMMUNITIES)
    }

    @Test
    fun `the floating chrome hides on deep routes and shows on the top-level ones`() {
        assertThat(floatingChromeVisible(Routes.CONVERSATIONS)).isTrue()
        assertThat(floatingChromeVisible(Routes.FEED)).isTrue()
        assertThat(floatingChromeVisible(Routes.CHAT)).isFalse()
        assertThat(floatingChromeVisible(ProfileRoutes.OWN)).isFalse()
        assertThat(floatingChromeVisible(Routes.REELS)).isFalse()
        assertThat(floatingChromeVisible(null)).isFalse()
    }

    @Test
    fun `the avatar opens my own page, never a third party route`() {
        assertThat(floatingAvatarProfileRoute("64b7f0a1c2d3e4f5a6b7c8d9")).isEqualTo(ProfileRoutes.OWN)
        assertThat(floatingAvatarProfileRoute(null)).isNull()
    }

    @Test
    fun `the game opens from the first rung, closest to the button (#17769)`() {
        assertThat(rootMenuLadderEntries().first()).isEqualTo(RootMenuLadderEntry.GAME)
        assertThat(RootMenuLadderEntry.GAME.badge).isNull()
    }

    @Test
    fun `hiding the game removes its rung and keeps the others in order (#17769)`() {
        val hidden = rootMenuLadderEntries(communitiesAvailable = true, gameHidden = true)
        assertThat(hidden).doesNotContain(RootMenuLadderEntry.GAME)
        assertThat(hidden).isEqualTo(rootMenuLadderEntries(communitiesAvailable = true).drop(1))
    }

    @Test
    fun `only the game rung carries the game attention dot (#18165)`() {
        val raised = GameAttention(chestReady = true, flameAtRisk = true)
        assertThat(RootMenuLadderEntry.GAME.showsAttentionDot(raised)).isTrue()
        assertThat(RootMenuLadderEntry.GAME.showsAttentionDot(GameAttention.None)).isFalse()
        assertThat(RootMenuLadderEntry.entries.filter { it != RootMenuLadderEntry.GAME }.map { it.showsAttentionDot(raised) })
            .doesNotContain(true)
    }

    @Test
    fun `the game rung names what the game signals, one whole sentence per case (#18165)`() {
        val game = RootMenuLadderEntry.GAME
        assertThat(game.attentionLabelKey(GameAttention.None)).isNull()
        assertThat(game.attentionLabelKey(GameAttention(chestReady = true, flameAtRisk = false))).isEqualTo("a11y_floating_rung_game_chest_ready")
        assertThat(game.attentionLabelKey(GameAttention(chestReady = false, flameAtRisk = true))).isEqualTo("a11y_floating_rung_game_flame_at_risk")
        assertThat(game.attentionLabelKey(GameAttention(chestReady = true, flameAtRisk = true))).isEqualTo("a11y_floating_rung_game_both")
        assertThat(RootMenuLadderEntry.NOTIFICATIONS.attentionLabelKey(GameAttention(chestReady = true, flameAtRisk = true))).isNull()
    }
}
