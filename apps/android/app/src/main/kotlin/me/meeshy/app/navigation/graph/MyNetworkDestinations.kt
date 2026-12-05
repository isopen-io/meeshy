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
import me.meeshy.app.contacts.MyNetworkTile
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.popFrom
import me.meeshy.app.navigation.pushFrom
import me.meeshy.app.navigation.rememberConversationOpener
import me.meeshy.app.navigation.rememberProfileOpenerOverSheet

/**
 * « Mes cercles » en écran (#21588) : la tuile Cercles de la vue Amis y mène. Les cercles ne sont plus un onglet du hub ;
 * leur écran est réemployé tel quel (`CirclesTab`). Chaque ouverture crée une entrée neuve : le rail repart de « Tout ».
 */
class MyNetworkDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.composable(ROUTE) { entry ->
            MyCirclesScreen(
                onBack = { navController.popFrom(entry) },
                onFindContacts = { navController.pushFrom(entry, FRIENDS_VIEW_ROUTE) },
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
 * Où mène une tuile « Mon réseau » : Amis et Carnet ouvrent « Mes amis » ([Routes.CONTACTS], la route d'hier, toujours
 * servie : le carnet du téléphone n'a pas encore d'écran sur Android), Cercles ouvre [MyNetworkDestinations.ROUTE].
 */
internal fun MyNetworkTile.route(): String = when (this) {
    MyNetworkTile.Friends, MyNetworkTile.Phonebook -> Routes.CONTACTS
    MyNetworkTile.Circles -> MyNetworkDestinations.ROUTE
}

/**
 * La vue Amis en écran, telle que ses routes la posent ([Routes.CONTACTS_DISCOVER] et la route « Demandes d'amis ») :
 * les tuiles ouvrent mon réseau, le menu ouvre les personnes bloquées.
 */
@Composable
internal fun FriendsDestination(navController: NavHostController, entry: NavBackStackEntry) {
    val openConversation = rememberConversationOpener(navController, entry)
    FriendsScreen(
        onBack = { navController.popFrom(entry) },
        onOpenProfile = rememberProfileOpenerOverSheet(navController),
        onOpenConversation = { openConversation(it, null) },
        onOpenNetwork = { tile -> navController.pushFrom(entry, tile.route()) },
        onOpenBlocked = { navController.pushFrom(entry, Routes.BLOCKED_USERS) },
    )
}
