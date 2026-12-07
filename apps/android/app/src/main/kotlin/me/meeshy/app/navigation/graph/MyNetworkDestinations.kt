package me.meeshy.app.navigation.graph

import androidx.compose.runtime.Composable
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.contacts.FriendsScreen
import me.meeshy.app.contacts.MyCirclesScreen
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.popFrom
import me.meeshy.app.navigation.pushFrom
import me.meeshy.app.navigation.rememberConversationOpener
import me.meeshy.app.navigation.rememberProfileOpenerOverSheet

/**
 * « Mes cercles » en écran (#21588) : le bouton Cercles de l'en-tête de la vue Amis y mène (#22022). Les cercles ne sont plus un onglet du hub ;
 * leur écran est réemployé tel quel (`CirclesTab`). Chaque ouverture crée une entrée neuve : le rail repart de « Tout ».
 */
class MyNetworkDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.composable(ROUTE) { entry ->
            val openConversation = rememberConversationOpener(navController, entry)
            MyCirclesScreen(
                onBack = { navController.popFrom(entry) },
                onFindContacts = { navController.pushFrom(entry, FRIENDS_VIEW_ROUTE) },
                onOpenProfile = rememberProfileOpenerOverSheet(navController),
                onOpenConversation = { openConversation(it, null) },
            )
        }
    }

    companion object {
        const val ROUTE = "contacts/circles"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface MyNetworkDestinationsModule {
    @Binds
    @IntoSet
    fun bind(contributor: MyNetworkDestinations): NavGraphContributor
}

/**
 * La vue Amis en écran, telle que ses routes la posent ([Routes.CONTACTS_DISCOVER] et la route « Demandes d'amis ») :
 * les boutons de l'en-tête ouvrent mes cercles ([MyNetworkDestinations.ROUTE]) et mon carnet — « Mes amis »
 * ([Routes.CONTACTS], la route d'hier, comme la tuile Carnet le faisait : le carnet du téléphone n'a pas encore d'écran
 * sur Android) ; le menu ouvre les personnes bloquées.
 */
@Composable
internal fun FriendsDestination(navController: NavHostController, entry: NavBackStackEntry) {
    val openConversation = rememberConversationOpener(navController, entry)
    FriendsScreen(
        onBack = { navController.popFrom(entry) },
        onOpenProfile = rememberProfileOpenerOverSheet(navController),
        onOpenConversation = { openConversation(it, null) },
        onOpenCircles = { navController.pushFrom(entry, MyNetworkDestinations.ROUTE) },
        onOpenPhonebook = { navController.pushFrom(entry, Routes.CONTACTS) },
        onOpenBlocked = { navController.pushFrom(entry, Routes.BLOCKED_USERS) },
    )
}
