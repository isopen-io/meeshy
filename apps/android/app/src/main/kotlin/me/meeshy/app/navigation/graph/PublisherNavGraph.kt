package me.meeshy.app.navigation.graph

import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.navArgument
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.pushFrom
import me.meeshy.app.navigation.sheetComposable
import me.meeshy.app.settings.PublisherScreen
import me.meeshy.app.settings.PublisherShopScreen

/** La fiche d'un créateur et ses trois boutiques (#24018) : chaque boutique ne s'ouvre que depuis la fiche. */
internal fun NavGraphBuilder.publisherNavGraph(navController: NavHostController) {
    sheetComposable(
        route = Routes.PUBLISHER,
        navController = navController,
        arguments = listOf(navArgument("slug") { type = NavType.StringType }),
    ) { entry, dismiss ->
        PublisherScreen(
            onBack = dismiss,
            onOpenShop = { shop ->
                val slug = entry.arguments?.getString("slug").orEmpty()
                navController.pushFrom(entry, Routes.publisherShop(slug, shop.wire))
            },
            onOpenProfile = { userId -> navController.pushFrom(entry, Routes.profile(userId)) },
        )
    }
    sheetComposable(
        route = Routes.PUBLISHER_SHOP,
        navController = navController,
        arguments = listOf(
            navArgument("slug") { type = NavType.StringType },
            navArgument("shop") { type = NavType.StringType },
        ),
    ) { entry, dismiss ->
        PublisherShopScreen(
            onBack = dismiss,
            onBuy = { domain, slug -> navController.pushFrom(entry, Routes.packShop(domain = domain.wire, pack = slug)) },
        )
    }
}
