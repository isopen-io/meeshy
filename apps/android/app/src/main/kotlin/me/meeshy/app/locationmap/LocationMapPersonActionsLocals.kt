package me.meeshy.app.locationmap

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.res.stringResource
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.app.contacts.SuggestionWriteStrings
import me.meeshy.app.contacts.circles.LocalLocationMapPersonActions
import me.meeshy.app.contacts.circles.LocationMapActions
import me.meeshy.app.contacts.circles.LocationMapPersonActions
import me.meeshy.app.contacts.circles.PersonCardAction
import me.meeshy.app.contacts.circles.PersonCardOffer
import me.meeshy.app.navigation.AppNavigator
import me.meeshy.app.navigation.CallRoute
import me.meeshy.app.navigation.LocalAppNavigator
import me.meeshy.app.navigation.Routes
import me.meeshy.app.profile.rememberBringTile
import me.meeshy.app.profile.rememberTalkieField
import me.meeshy.app.profile.rememberTalkieTile
import me.meeshy.app.startup.AppLocalsProvider
import me.meeshy.feature.contacts.R as ContactsR
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.conversation.DirectOpenResult
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.feedback.FeedbackToastKind
import me.meeshy.sdk.model.relation.SharedLocationPin
import me.meeshy.sdk.network.NetworkMonitor

/** Le direct d'une personne de la carte, ouvert ou créé ; mis en file ou refusé, un toast le dit et rien ne s'ouvre. */
internal class MapPersonDirect(
    private val open: suspend (String) -> DirectOpenResult,
    private val toasts: FeedbackToastCenter,
    private val strings: SuggestionWriteStrings,
) {
    suspend fun conversationWith(userId: String): String? {
        val result = try {
            open(userId)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            DirectOpenResult.Failed
        }
        return when (result) {
            is DirectOpenResult.Opened -> result.conversationId
            DirectOpenResult.Queued -> null.also { toasts.show(strings.queued(), FeedbackToastKind.INFO) }
            DirectOpenResult.Failed -> null.also { toasts.show(strings.failed(), FeedbackToastKind.ERROR) }
        }
    }
}

/**
 * LES ACTIONS DE LA CARTE UNIFIÉE, POUR CHAQUE PERSONNE (#22546, iso `UnifiedMapPersonCard` + `UnifiedMapPersonActions`) :
 * fournies UNE fois à la racine, elles servent tous les écrans qui ouvrent la carte (amis, contacts, mon profil, le
 * profil d'une personne, l'alerte « un Sang s'approche »). Écrire ouvre le direct ; Appeler l'ouvre puis appelle ;
 * Talkie et Bring sont les tuiles du profil, sur la même machine. Chacune n'apparaît que si elle est offerte
 * ([PersonCardOffer]) ; la carte se referme avant de quitter l'écran.
 */
class LocationMapPersonActionsLocals @Inject constructor(
    private val opener: DirectConversationOpener,
    private val toasts: FeedbackToastCenter,
    private val strings: SuggestionWriteStrings,
    private val network: NetworkMonitor,
) : AppLocalsProvider {

    @Composable
    override fun Provide(content: @Composable () -> Unit) {
        val navigator = LocalAppNavigator.current
        val scope = rememberCoroutineScope()
        val online by network.isOnline.collectAsState()
        val direct = remember { MapPersonDirect(opener::openOrCreate, toasts, strings) }
        val actions: LocationMapPersonActions = remember(navigator, scope, online) {
            { pin, close -> personActions(pin, close, isOffline = !online, PersonGo(direct, scope, navigator)) }
        }
        CompositionLocalProvider(LocalLocationMapPersonActions provides actions, content = content)
    }
}

/** Quitter la carte vers le direct ou vers l'appel d'une personne. */
private class PersonGo(val direct: MapPersonDirect, val scope: CoroutineScope, val navigator: AppNavigator?) {
    fun toConversation(userId: String, route: (String) -> String) {
        scope.launch { direct.conversationWith(userId)?.let { navigator?.navigate(route(it)) } }
    }
}

@Composable
private fun personActions(pin: SharedLocationPin, close: () -> Unit, isOffline: Boolean, go: PersonGo): LocationMapActions {
    val name = pin.name ?: stringResource(ContactsR.string.circles_locations_someone)
    val offered = PersonCardOffer.offered(pin.circle, isOffline, bringIsAvailable = true)
    return LocationMapActions(
        onWrite = if (PersonCardAction.WRITE in offered) ({ close(); go.toConversation(pin.userId) { Routes.chat(it) } }) else null,
        onCall = if (PersonCardAction.CALL in offered) ({ close(); go.toConversation(pin.userId) { CallRoute.path(it, name, isVideo = false) } }) else null,
        talkie = if (PersonCardAction.TALKIE in offered) rememberTalkieTile(pin.userId, name) else null,
        talkieField = if (PersonCardAction.TALKIE in offered) rememberTalkieField(pin.userId) else null,
        bring = if (PersonCardAction.BRING in offered) rememberBringTile(pin.userId, name) else null,
    )
}

@Module
@InstallIn(SingletonComponent::class)
abstract class LocationMapPersonActionsModule {
    @Binds
    @IntoSet
    abstract fun bindLocationMapPersonActions(provider: LocationMapPersonActionsLocals): AppLocalsProvider
}
