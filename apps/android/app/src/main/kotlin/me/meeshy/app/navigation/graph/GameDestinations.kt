package me.meeshy.app.navigation.graph

import me.meeshy.app.navigation.isOnTop
import me.meeshy.app.navigation.navigateSingleTop
import me.meeshy.app.navigation.popFrom
import me.meeshy.app.navigation.pushFrom
import androidx.compose.runtime.LaunchedEffect
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.composable
import androidx.navigation.navArgument
import androidx.navigation.navDeepLink
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.game.notebook.GameNotebookScreen
import me.meeshy.app.game.pages.AtlasScreen
import me.meeshy.app.game.pages.GameSettingsScreen
import me.meeshy.app.game.pages.LeagueScreen
import me.meeshy.app.game.pages.PrestigeScreen
import me.meeshy.app.game.pages.SeasonScreen
import me.meeshy.app.game.progression.GameRulesScreen
import me.meeshy.app.game.progression.GameRulesSection
import me.meeshy.app.game.pages.ShowcaseScreen
import me.meeshy.app.game.progression.ProgressionConceptScreen
import me.meeshy.app.game.progression.ProgressionScreen
import me.meeshy.app.game.progression.ProgressionSection
import me.meeshy.app.game.progression.ProgressionSectionScreen
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.backToConversations
import me.meeshy.sdk.model.game.GameTarget
import me.meeshy.sdk.model.game.pages.GamePage
import me.meeshy.sdk.model.game.progression.ProgressionConcept
import me.meeshy.sdk.model.game.rules.GameRulesFocus
import me.meeshy.sdk.model.game.rules.GlossaryKey

/** Les routes du jeu : la première page « Progression » et la fiche d'un concept (iOS `Route.progression`, `.progressionConcept`). */
object GameRoutes {
    const val CONCEPT_ARG = "concept"

    const val PROGRESSION = "progression"
    const val CONCEPT = "progression/{$CONCEPT_ARG}"

    const val PAGE_ARG = "page"
    const val PAGE = "progression/page/{$PAGE_ARG}"

    const val SECTION_ARG = "section"
    const val SECTION = "progression/section/{$SECTION_ARG}"

    /** La Chronique (iOS `Route.progressionNotebook`) : les étapes du jeu qui attendent leur photo. */
    const val NOTEBOOK = "progression/notebook"

    const val RULES_ARG = "rules"
    const val RULES = "progression/rules/{$RULES_ARG}"
    private const val RULES_TOP_ARG = "top"

    /** Le lien profond de la première page (iOS `RootView` : `progression`). */
    val PROGRESSION_DEEP_LINKS: List<String> = listOf("meeshy://$PROGRESSION")

    fun concept(concept: ProgressionConcept): String = "$PROGRESSION/${concept.wire}"

    /** Une sous-page du jeu (iOS `Route.gamePage`) : Ligue, Voyage, Vitrine, Atlas, Renaissance, Réglages. */
    fun page(page: GamePage): String = "$PROGRESSION/page/${page.wire}"

    /** Une section d'une fiche (iOS `Route.progressionSection`) : la page des hauts faits ; son parent est la fiche. */
    fun section(section: ProgressionSection): String = "$PROGRESSION/section/${section.wire}"

    /** Le carnet des règles ouvert à une section (iOS `Route.progressionRules`) : « Comprendre les médailles ». */
    fun rules(section: GameRulesSection): String = "$PROGRESSION/rules/${section.wire}"

    /** Le carnet ouvert à une règle (iOS `Route.progressionRules(rule:)`) : elle défile en haut et se teinte un instant. */
    fun rule(index: Int): String = "$PROGRESSION/rules/${GameRulesFocus.Rule(index).wire}"

    /**
     * « Comment ça marche » de la fiche d'un concept (iOS `GameNavigationMap.rulesEntry(of:)`, web `concept-<clé>`) : le
     * carnet ouvert à l'entrée du glossaire qui l'explique. Poussé au-dessus de la fiche : le retour y ramène.
     */
    fun rulesEntry(concept: ProgressionConcept): String =
        "$PROGRESSION/rules/${GameRulesFocus.Concept(GlossaryKey.Concept(concept)).wire}"

    /**
     * « Comment ça marche » d'une page dédiée (#22070, iOS `GameNavigationMap.rulesEntry(of: GamePage)`, web `regle`) :
     * l'entrée du concept dont elle est la sous-page ; les Réglages, sous-page d'aucun concept, ouvrent la section des règles.
     */
    fun rulesEntry(page: GamePage): String = page.concept?.let { rulesEntry(it) } ?: rules(GameRulesSection.Regles)

    /** « Comment ça marche » d'une section du hub ; nul pour les Médailles, qui ont déjà « Comprendre les médailles ». */
    fun rulesEntry(section: ProgressionSection): String? =
        if (section == ProgressionSection.Badges) null else rulesEntry(section.concept)

    /** « Comment ça marche » de la première page (iOS `onOpenRules(nil)`) : le carnet ouvert en haut, sans section visée. */
    const val RULES_TOP: String = "$PROGRESSION/rules/$RULES_TOP_ARG"

    /** La route d'un écran du jeu ouvert par une entrée extérieure (notification) : [GameTarget]. */
    fun route(target: GameTarget): String = when (target) {
        GameTarget.Home -> PROGRESSION
        is GameTarget.Concept -> concept(target.concept)
        is GameTarget.Page -> page(target.page)
    }
}

/**
 * Les destinations du jeu, contribuées au `NavHost` racine sans éditer `MeeshyApp` : l'entrée des Réglages (Outils)
 * ouvre la première page, dont chaque carte pousse la fiche de son concept dans la pile — la fiche reçoit le retour
 * système et le glissement depuis le bord, comme le push d'iOS.
 */
class GameDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.composable(
            route = GameRoutes.PROGRESSION,
            deepLinks = GameRoutes.PROGRESSION_DEEP_LINKS.map { pattern -> navDeepLink { uriPattern = pattern } },
        ) { entry ->
            ProgressionScreen(
                onBack = { navController.popFrom(entry) },
                onOpenConcept = { navController.pushFrom(entry, GameRoutes.concept(it)) },
                onOpenSettings = { navController.pushFrom(entry, GameRoutes.page(GamePage.Settings)) },
                onOpenRules = { navController.pushFrom(entry, GameRoutes.RULES_TOP) },
                onOpenNotebook = { navController.pushFrom(entry, GameRoutes.NOTEBOOK) },
                onOpenConversations = {
                    if (navController.isOnTop(entry) && !navController.backToConversations()) {
                        navController.navigateSingleTop(Routes.CONVERSATIONS)
                    }
                },
            )
        }
        builder.composable(
            route = GameRoutes.NOTEBOOK,
        ) { entry ->
            GameNotebookScreen(onBack = { navController.popFrom(entry) })
        }
        builder.composable(
            route = GameRoutes.PAGE,
            arguments = listOf(navArgument(GameRoutes.PAGE_ARG) { type = NavType.StringType }),
        ) { entry ->
            val page = GamePage.fromWire(entry.arguments?.getString(GameRoutes.PAGE_ARG))
            val back: () -> Unit = { navController.popFrom(entry) }
            // « Comment ça marche » d'une page dédiée (#22070) : le carnet ouvert à son entrée, poussé au-dessus d'elle.
            val rules: (GamePage) -> () -> Unit = { target -> { navController.pushFrom(entry, GameRoutes.rulesEntry(target)) } }
            when (page) {
                GamePage.League -> LeagueScreen(onBack = back, onOpenRules = rules(GamePage.League))
                GamePage.Season -> SeasonScreen(onBack = back, onOpenRules = rules(GamePage.Season))
                GamePage.Showcase -> ShowcaseScreen(onBack = back, onOpenRules = rules(GamePage.Showcase))
                GamePage.Atlas -> AtlasScreen(onBack = back, onOpenRules = rules(GamePage.Atlas))
                GamePage.Prestige -> PrestigeScreen(onBack = back, onOpenRules = rules(GamePage.Prestige))
                GamePage.Settings -> GameSettingsScreen(onBack = back, onOpenRules = rules(GamePage.Settings))
                null -> LaunchedEffect(Unit) { navController.popFrom(entry) }
            }
        }
        builder.composable(
            route = GameRoutes.SECTION,
            arguments = listOf(navArgument(GameRoutes.SECTION_ARG) { type = NavType.StringType }),
        ) { entry ->
            val section = ProgressionSection.fromWire(entry.arguments?.getString(GameRoutes.SECTION_ARG))
            if (section == null) {
                LaunchedEffect(Unit) { navController.popFrom(entry) }
            } else {
                ProgressionSectionScreen(
                    section = section,
                    onBack = { navController.popFrom(entry) },
                    onOpenBadgesGuide = { navController.openBadgesGuide(entry) },
                    onOpenRules = GameRoutes.rulesEntry(section)?.let { route -> { navController.pushFrom(entry, route) } },
                )
            }
        }
        builder.composable(
            route = GameRoutes.RULES,
            arguments = listOf(navArgument(GameRoutes.RULES_ARG) { type = NavType.StringType }),
        ) { entry ->
            val wire = entry.arguments?.getString(GameRoutes.RULES_ARG)
            val focus = GameRulesFocus.parse(wire)
            GameRulesScreen(
                onBack = { navController.popFrom(entry) },
                focused = GameRulesSection.fromWire(wire),
                focusedRule = (focus as? GameRulesFocus.Rule)?.index,
                focusedConcept = (focus as? GameRulesFocus.Concept)?.key,
            )
        }
        builder.composable(
            route = GameRoutes.CONCEPT,
            arguments = listOf(navArgument(GameRoutes.CONCEPT_ARG) { type = NavType.StringType }),
        ) { entry ->
            val concept = ProgressionConcept.fromWire(entry.arguments?.getString(GameRoutes.CONCEPT_ARG))
            if (concept == null) {
                LaunchedEffect(Unit) { navController.popFrom(entry) }
            } else {
                ProgressionConceptScreen(
                    concept = concept,
                    onBack = { navController.popFrom(entry) },
                    onOpenConcept = { navController.pushFrom(entry, GameRoutes.concept(it)) },
                    onOpenPage = { navController.pushFrom(entry, GameRoutes.page(it)) },
                    onOpenSection = { navController.pushFrom(entry, GameRoutes.section(it)) },
                    onOpenBadgesGuide = { navController.openBadgesGuide(entry) },
                    onOpenRules = { navController.pushFrom(entry, GameRoutes.rulesEntry(it)) },
                )
            }
        }
    }

    /**
     * « Comprendre les médailles » (iOS `GameNavigationMap.badgesGuide`) : le carnet est une porte de la PREMIÈRE page —
     * son retour y ramène, quelle que soit la fiche ou la section d'où l'on vient.
     */
    private fun NavHostController.openBadgesGuide(entry: NavBackStackEntry) {
        pushFrom(entry, GameRoutes.rules(GameRulesSection.Badges)) {
            popUpTo(GameRoutes.PROGRESSION)
            launchSingleTop = true
        }
    }

}

@Module
@InstallIn(SingletonComponent::class)
internal interface GameDestinationsModule {
    @Binds
    @IntoSet
    fun bind(contributor: GameDestinations): NavGraphContributor
}
