package me.meeshy.app.navigation.graph

import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.compose.composable
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject

/**
 * La vue « Amis » des contacts (#21317), ouverte directement : la ligne « Demandes d'amis » de MA page y mène,
 * et les demandes à répondre en sont la première section. La route garde son adresse.
 */
class FriendRequestsDestinations @Inject constructor() : NavGraphContributor {
    override fun contribute(builder: NavGraphBuilder, navController: NavHostController) {
        builder.composable(ROUTE) { entry -> FriendsDestination(navController, entry) }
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
