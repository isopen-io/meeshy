package me.meeshy.ui.component

import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithContentDescription
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import java.io.File
import me.meeshy.sdk.model.avatar.AvatarCircleLevels
import me.meeshy.sdk.model.avatar.AvatarContext
import me.meeshy.sdk.model.relation.RelationLevel
import me.meeshy.sdk.relation.AvatarCircleStore
import me.meeshy.ui.accessibility.LocalReduceMotion
import me.meeshy.ui.component.avatar.AvatarCircleBadgeTestTag
import me.meeshy.ui.component.avatar.LocalAvatarCircleStore
import me.meeshy.ui.theme.MeeshyTheme
import org.junit.Assert.assertTrue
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

    // Sang rouge, Proche flamme (#20532)

    @Test
    fun `la pastille lit un helper unique : Sang en rouge sang, Proche en degrade jaune-orange-rouge`() {
        val source = badgeViewSource()
        val style = checkNotNull(helperBody("circleBadgeStyle", source)) {
            "le style de la pastille passe par un helper unique `circleBadgeStyle(level)`"
        }
        assertTrue("la goutte de Sang est rouge sang plein", style.contains("MeeshyPalette.ErrorStrong"))
        assertTrue("la flamme de Proche part du jaune", style.contains("MeeshyPalette.Warning"))
        assertTrue("la flamme de Proche passe par l'orange", style.contains("MeeshyPalette.Orange500"))
        assertTrue("le scintillement de Proche est coupe par LocalReduceMotion", source.contains("LocalReduceMotion"))
    }

    @Test
    fun `Sang et Proche ne retombent jamais sur l'indigo ni le blanc`() {
        val style = checkNotNull(helperBody("circleBadgeStyle", badgeViewSource()))
        assertTrue("Sang/Proche ne reprennent pas le fond de marque", !style.contains("Indigo500"))
        assertTrue("Sang/Proche ne reprennent pas le glyphe blanc", !style.contains("Color.White"))
    }

    @Test
    fun `sous LocalReduceMotion, la pastille de Proche se peint toujours, sans scintillement`() {
        compose.setContent {
            MeeshyTheme {
                CompositionLocalProvider(
                    LocalAvatarCircleStore provides FixedStore(mapOf("ali" to RelationLevel.CLOSE)),
                    LocalReduceMotion provides true,
                ) {
                    MeeshyAvatar(name = "Ali", context = AvatarContext.ConversationHeaderCollapsed, isUser = true, circleUserId = "ali")
                }
            }
        }
        badges().assertCountEquals(1)
    }

    private fun badgeViewSource(): String {
        var dir: File? = File("").absoluteFile
        while (dir != null) {
            val candidate = File(dir, "apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/avatar/AvatarCircleBadgeView.kt")
            if (candidate.isFile) return candidate.readText()
            dir = dir.parentFile
        }
        error("AvatarCircleBadgeView.kt introuvable depuis ${File("").absolutePath}")
    }

    /** Le corps de `fun ...<name>(...) { ... }`, jusqu'a l'accolade fermante de la fonction. */
    private fun helperBody(name: String, source: String): String? {
        var start = -1
        var searchFrom = 0
        while (start < 0) {
            val funAt = source.indexOf("fun ", searchFrom)
            if (funAt < 0) return null
            val paren = source.indexOf('(', funAt)
            if (paren < 0 || !source.substring(funAt, paren).contains(name)) {
                searchFrom = funAt + 4
                continue
            }
            start = funAt
        val open = source.indexOf('{', start)
        if (open < 0) return null
        var depth = 0
        for (index in open until source.length) {
            when (source[index]) {
                '{' -> depth++
                '}' -> {
                    depth--
                    if (depth == 0) return source.substring(open, index + 1)
                }
            }
        }
        return null
    }
}
