package me.meeshy.app.navigation.graph

import me.meeshy.app.navigation.popFrom
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import me.meeshy.app.contacts.ContactsScreen
import me.meeshy.app.contacts.ContactsTab
import me.meeshy.app.navigation.Routes
import me.meeshy.app.navigation.rememberConversationOpener
import me.meeshy.app.navigation.rememberProfileOpenerOverSheet

/**
 * La vue « Amis » des contacts (#21317), ouverte directement : la ligne « Demandes d'amis » de MA page y mène,
 * et les demandes à répondre en sont la première section. La route garde son adresse.
 */
class FriendRequestsDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.composable(ROUTE) { entry ->
            val openConversation = rememberConversationOpener(navController, entry)
            ContactsScreen(
                onBack = { navController.popFrom(entry) },
                initialTab = ContactsTab.Friends,
                onOpenProfile = rememberProfileOpenerOverSheet(navController),
                onOpenConversation = { openConversation(it, null) },
            )
        }
    }

    companion object {
        const val ROUTE = "contacts/requests"
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal interface FriendRequestsDestinationsModule {
    @Binds
    @IntoSet
    fun bind(contributor: FriendRequestsDestinations): NavGraphContributor
}
