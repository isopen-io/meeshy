package me.meeshy.app.navigation

import androidx.activity.compose.BackHandler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.FiniteAnimationSpec
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.ProvidedValue
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.hilt.navigation.compose.hiltViewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavController
import kotlinx.coroutines.launch
import me.meeshy.app.R
import me.meeshy.app.navigation.graph.CommunityRoutes
import me.meeshy.app.navigation.graph.GameRoutes
import me.meeshy.app.navigation.graph.LinksRoutes
import me.meeshy.sdk.chrome.FloatingButtonPositionStore
import me.meeshy.sdk.model.chrome.FloatingMenuLadder
import me.meeshy.sdk.model.game.GameAttention
import me.meeshy.ui.component.auth.AnimatedBrandLogo
import me.meeshy.ui.component.chrome.FloatingButtonSemantics
import me.meeshy.ui.component.chrome.FloatingButtonSize
import me.meeshy.ui.component.chrome.FloatingRestingHead
import me.meeshy.ui.component.chrome.LocalFloatingRestingHead
import me.meeshy.ui.component.chrome.MeeshyFloatingButtons
import me.meeshy.ui.component.chrome.MeeshyMenuLadder
import me.meeshy.ui.component.chrome.MeeshyMenuVeil
import me.meeshy.ui.component.chrome.RadialMenuItem
import me.meeshy.ui.component.kit.MeeshyGlassRecipe
import me.meeshy.ui.motion.meeshySpec
import me.meeshy.ui.theme.MeeshyIconSize
import me.meeshy.ui.theme.MeeshyPalette
import me.meeshy.ui.theme.hexColor

/**
 * Les deux boutons flottants (Flux a gauche, avatar a droite) et l'echelle du menu — portage de
 * `RootFloatingChrome.swift`. Isoles dans LEUR PROPRE scope de recomposition : avatar, badges,
 * positions et echelle sont lus ICI, jamais dans `MeeshyApp` — sinon une notification qui arrive
 * invaliderait le lambda `builder` du NavHost et reconstruirait tout le graphe. [hiltViewModel]
 * resout ici la MEME instance Activity-scopee de [ChromeViewModel] que celle hissee dans `MeeshyApp`.
 *
 * Gestes (parite iOS) : Flux tap = bascule Flux <-> Conversations, appui long = Reels ; avatar
 * tap = deplie l'echelle, second tap ou appui long = MA page de profil ([floatingAvatarProfileRoute]).
 * Un tap sur le voile, ou le retour systeme, referme l'echelle.
 */
@Composable
internal fun MeeshyFloatingChrome(
    navController: NavController,
    currentRoute: String?,
    floatingButtonPositions: FloatingButtonPositionStore,
) {
    val chromeViewModel: ChromeViewModel = hiltViewModel()
    val currentUser by chromeViewModel.currentUser.collectAsStateWithLifecycle()
    val unread by chromeViewModel.unreadNotifications.collectAsStateWithLifecycle()
    val gameHidden by chromeViewModel.gameHidden.collectAsStateWithLifecycle()
    val actsRing by chromeViewModel.actsRing.collectAsStateWithLifecycle()
    val gameAttention by chromeViewModel.gameAttention.collectAsStateWithLifecycle()
    val leftStorage by floatingButtonPositions.leftStorage.collectAsStateWithLifecycle()
    val rightStorage by floatingButtonPositions.rightStorage.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var menuExpanded by rememberSaveable { mutableStateOf(false) }
    val feedOpen = currentRoute == Routes.FEED
    val ladderItems = rememberMenuLadderItems(navController, unread, gameHidden, gameAttention)
    val navigateToProfile: () -> Unit = {
        floatingAvatarProfileRoute(currentUser?.id)?.let { route -> navController.navigateToTopLevel(route) }
    }

    // Monte a l'ouverture, donc le dernier inscrit : le retour referme l'echelle avant de quitter le Flux (#16676).
    if (menuExpanded) BackHandler { menuExpanded = false }

    val itemHint = stringResource(R.string.a11y_menu_item_hint)
    val restingHead = LocalFloatingRestingHead.current.takeIf { floatingRestingHeadApplies(currentRoute) }
    MeeshyFloatingButtons(
        restingHeadBottom = { restingHead?.bottomInWindow ?: Float.NaN },
        leftStorage = leftStorage,
        rightStorage = rightStorage,
        onLeftStorageChange = { scope.launch { floatingButtonPositions.setLeftStorage(it) } },
        onRightStorageChange = { scope.launch { floatingButtonPositions.setRightStorage(it) } },
        onLeftTap = { navController.navigateToTopLevel(leftButtonTapTarget(currentRoute)) },
        onLeftLongPress = { navController.navigate(Routes.reels()) },
        onRightTap = {
            if (menuExpanded) {
                menuExpanded = false
                navigateToProfile()
            } else {
                menuExpanded = true
            }
        },
        onRightLongPress = {
            menuExpanded = false
            navigateToProfile()
        },
        leftSemantics = FloatingButtonSemantics(
            label = stringResource(R.string.tab_feed),
            hint = stringResource(R.string.a11y_floating_feed_hint),
            value = if (feedOpen) stringResource(R.string.a11y_state_open) else null,
        ),
        rightSemantics = FloatingButtonSemantics(
            label = stringResource(R.string.a11y_floating_menu),
            hint = stringResource(R.string.a11y_floating_menu_hint),
            value = chromeMenuA11yValue(
                notifications = if (unread > 0) pluralStringResource(R.plurals.a11y_floating_menu_unread, unread, unread) else null,
                acts = actsRing?.let { stringResource(R.string.a11y_floating_menu_acts, it.done, it.total) },
                menuExpanded = menuExpanded,
            ),
            actionName = stringResource(R.string.a11y_edit_profile),
        ),
        behindButtons = { MeeshyMenuVeil(expanded = menuExpanded, onDismiss = { menuExpanded = false }) },
        aboveButtons = { geometry, layout ->
            MeeshyMenuLadder(
                items = ladderItems,
                expanded = menuExpanded,
                menuCenter = layout.menu,
                opensDownward = geometry.menuOpensDownward(layout.menu, FloatingMenuLadder.extent(ladderItems.size)),
                itemHint = itemHint,
                onDismiss = { menuExpanded = false },
            )
        },
        leftContent = { FeedButtonFace(feedOpen = feedOpen) },
        rightContent = {
            ChromeAvatarButton(
                user = currentUser,
                avatarUrl = chromeViewModel.avatarModel(currentUser),
                unreadCount = unread,
                menuExpanded = menuExpanded,
                actsRing = actsRing,
            )
        },
    )
}

/** Le degrade du disque Flux : erreur -> indigo300, du haut-gauche au bas-droite. */
internal fun feedButtonGradientColors(): List<Color> = listOf(MeeshyPalette.Error, MeeshyPalette.Indigo300)

/** Le fondu enchaîné du visage Flux (K13 : 200 ms) ; sous « Réduire les animations », le changement est immédiat. */
internal fun feedButtonFaceSpec(reduce: Boolean): FiniteAnimationSpec<Float> =
    meeshySpec(reduce, tween(MeeshyGlassRecipe.TONE_FADE_MILLIS))

/** Le disque Flux : cercle plein degrade, pile blanche — le logo anime quand le Flux est ouvert. */
@Composable
private fun FeedButtonFace(feedOpen: Boolean) {
    Box(
        modifier = Modifier
            .size(FloatingButtonSize)
            .background(Brush.linearGradient(feedButtonGradientColors()), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Crossfade(
            targetState = feedOpen,
            animationSpec = feedButtonFaceSpec(FeedOverlayTransition.reduceMotion),
            label = "feedButtonFace",
        ) { open ->
            if (open) {
                AnimatedBrandLogo(
                    modifier = Modifier.size(MeeshyIconSize.xxxl),
                    color = MeeshyPalette.White,
                    lineWidth = 3.dp,
                    continuous = true,
                )
            } else {
                Icon(
                    imageVector = FeedButtonIcon,
                    contentDescription = null,
                    tint = MeeshyPalette.White,
                    modifier = Modifier.size(MeeshyIconSize.xxl),
                )
            }
        }
    }
}

@Composable
private fun RootMenuLadderEntry.label(): String = stringResource(
    when (this) {
        RootMenuLadderEntry.GAME -> R.string.menu_game
        RootMenuLadderEntry.LINKS -> R.string.menu_my_links
        RootMenuLadderEntry.NOTIFICATIONS -> R.string.menu_notifications
        RootMenuLadderEntry.CALLS -> R.string.tab_calls
        RootMenuLadderEntry.COMMUNITIES -> R.string.menu_communities
        RootMenuLadderEntry.CONTACTS -> R.string.menu_contacts
        RootMenuLadderEntry.SETTINGS -> R.string.menu_settings
    },
)

/** Le nom de « Ma Legende » quand le jeu signale quelque chose (#18165) ; `null` = le nom du barreau. */
@Composable
private fun RootMenuLadderEntry.attentionLabel(attention: GameAttention): String? = when (attentionLabelKey(attention)) {
    "a11y_floating_rung_game_both" -> stringResource(R.string.a11y_floating_rung_game_both)
    "a11y_floating_rung_game_chest_ready" -> stringResource(R.string.a11y_floating_rung_game_chest_ready)
    "a11y_floating_rung_game_flame_at_risk" -> stringResource(R.string.a11y_floating_rung_game_flame_at_risk)
    else -> null
}

private fun NavController.openLadderEntry(entry: RootMenuLadderEntry) {
    when (entry) {
        RootMenuLadderEntry.GAME -> navigate(GameRoutes.PROGRESSION) { launchSingleTop = true }
        RootMenuLadderEntry.LINKS -> navigate(LinksRoutes.HUB)
        RootMenuLadderEntry.NOTIFICATIONS -> navigateToTopLevel(Routes.NOTIFICATIONS)
        RootMenuLadderEntry.CALLS -> navigateToTopLevel(Routes.CALLS)
        RootMenuLadderEntry.COMMUNITIES -> navigate(CommunityRoutes.LIST)
        RootMenuLadderEntry.CONTACTS -> navigate(Routes.CONTACTS)
        RootMenuLadderEntry.SETTINGS -> navigateToTopLevel(Routes.SETTINGS)
    }
}

/** Les barreaux de l'echelle, resolus depuis les descripteurs purs de [rootMenuLadderEntries]. */
@Composable
private fun rememberMenuLadderItems(
    navController: NavController,
    unreadNotifications: Int,
    gameHidden: Boolean,
    gameAttention: GameAttention,
): List<RadialMenuItem> {
    val entries = remember(gameHidden) { rootMenuLadderEntries(gameHidden = gameHidden) }
    val labels = entries.map { it.attentionLabel(gameAttention) ?: it.label() }
    return remember(labels, unreadNotifications, gameAttention) {
        entries.mapIndexed { index, entry ->
            RadialMenuItem(
                icon = entry.icon(),
                label = labels[index],
                color = hexColor(entry.colorHex),
                badgeCount = entry.badgeCount(unreadNotifications),
                dot = entry.showsAttentionDot(gameAttention),
                onSelect = { navController.openLadderEntry(entry) },
            )
        }
    }
}

/**
 * Vrai sur la seule destination qui publie une tete au repos (#21994) : la liste des conversations, dont le rail et
 * les filtres ne passent jamais sous un disque. Une tete encore composee pendant une transition vers un autre ecran
 * ne deplace rien.
 */
internal fun floatingRestingHeadApplies(currentRoute: String?): Boolean = currentRoute == Routes.CONVERSATIONS

/** La tete au repos partagee par le NavHost (qui l'ecrit) et le calque des disques (qui la lit), fournie a la racine. */
@Composable
internal fun floatingRestingHeadProvision(): ProvidedValue<FloatingRestingHead?> =
    LocalFloatingRestingHead provides remember { FloatingRestingHead() }
