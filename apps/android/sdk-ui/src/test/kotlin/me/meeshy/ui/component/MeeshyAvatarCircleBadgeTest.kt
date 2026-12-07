package me.meeshy.ui.component

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import me.meeshy.sdk.model.avatar.AvatarCircleLevels
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.relation.AvatarCircleStore
import me.meeshy.ui.component.avatar.AvatarCircleBadgeTestTag
import me.meeshy.ui.component.avatar.LocalAvatarCircleStore
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** La pastille de cercle, en bas à gauche de l'avatar (#20178) — miroir d'`AvatarCircleBadge` (iOS). */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class MeeshyAvatarCircleBadgeTest {

    @get:Rule
    val compose = createComposeRule()

    private class FixedStore(levels: Map<String, RelationLevel>) : AvatarCircleStore {
        override val levels: StateFlow<AvatarCircleLevels> = MutableStateFlow(AvatarCircleLevels(levels))
    }

    private fun show(
        store: AvatarCircleStore?,
        context: AvatarContext = AvatarContext.ConversationHeaderCollapsed,
        isUser: Boolean = true,
        userId: String? = "ali",
    ) {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(LocalAvatarCircleStore provides store) {
                    MeeshyAvatar(name = "Ali", context = context, isUser = isUser, circleUserId = userId)
                }
            }
        }
    }

    private fun badges() = compose.onAllNodesWithTag(AvatarCircleBadgeTestTag, useUnmergedTree = true)

    @Test
    fun `une personne de mes cercles porte sa pastille, et TalkBack dit le cercle apres le nom`() {
        show(FixedStore(mapOf("ali" to RelationLevel.CLOSE)))
        badges().assertCountEquals(1)
        compose.onNodeWithContentDescription("Ali, circle Close", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `hors cercle, aucune pastille`() {
        show(FixedStore(mapOf("ali" to RelationLevel.PUBLIC)))
        badges().assertCountEquals(0)
        compose.onNodeWithContentDescription("Ali", useUnmergedTree = true).assertExists()
    }

    @Test
    fun `sous 28 dp, la pastille ne se peint pas`() {
        show(FixedStore(mapOf("ali" to RelationLevel.BLOOD)), context = AvatarContext.Custom(24f))
        badges().assertCountEquals(0)
    }

    @Test
    fun `une entite ne porte jamais de pastille`() {
        show(FixedStore(mapOf("ali" to RelationLevel.BLOOD)), isUser = false)
        badges().assertCountEquals(0)
    }

    @Test
    fun `sans annuaire ni identifiant, rien n'est fabrique`() {
        show(null)
        badges().assertCountEquals(0)
    }
}
