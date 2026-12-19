package me.meeshy.app.contacts

import android.content.Context
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.lifecycle.HiltViewModel
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.launch
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.conversation.DirectConversationOpener
import me.meeshy.sdk.conversation.DirectOpenResult
import me.meeshy.sdk.conversation.PendingComposerLaunchStore
import me.meeshy.sdk.feedback.FeedbackToastCenter
import me.meeshy.sdk.model.composer.ComposerLaunch
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/** Les libellés des toasts de « Écrire », derrière une couture pour que le ViewModel reste testable sans Android. */
interface SuggestionWriteStrings {
    fun queued(): String
    fun failed(): String
}

internal class AndroidSuggestionWriteStrings @Inject constructor(
    @ApplicationContext private val context: Context,
) : SuggestionWriteStrings {
    override fun queued(): String = context.getString(R.string.contacts_friends_write_queued)
    override fun failed(): String = context.getString(R.string.contacts_friends_write_failed)
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class SuggestionWriteStringsModule {
    @Binds
    abstract fun bind(impl: AndroidSuggestionWriteStrings): SuggestionWriteStrings
}

/**
 * « Écrire » à une personne proposée (#21341) ou à un ami (#22022) : ouvre ou crée la conversation directe par le
 * [DirectConversationOpener] partagé, sans attendre qu'elle soit devenue une amie. Ouverte, son
 * identifiant part sur [opened] et l'écran y navigue ; mise en file hors ligne ou refusée, un toast
 * le dit. Un second toucher pendant qu'une ouverture est en cours est ignoré. Avec un [ComposerLaunch]
 * (la caméra d'une ligne d'ami), la demande est posée au [PendingComposerLaunchStore] AVANT la navigation :
 * le fil qui s'ouvre la prend et lance l'appareil photo ou la feuille des pièces jointes.
 */
@HiltViewModel
class SuggestionWriteViewModel @Inject constructor(
    private val opener: DirectConversationOpener,
    private val toasts: FeedbackToastCenter,
    private val strings: SuggestionWriteStrings,
    private val launches: PendingComposerLaunchStore,
) : ViewModel() {

    private val _opened = MutableSharedFlow<String>(extraBufferCapacity = 1)
    val opened: SharedFlow<String> = _opened.asSharedFlow()

    private var job: Job? = null

    fun write(userId: String, composerLaunch: ComposerLaunch? = null) {
        if (userId.isBlank() || job?.isActive == true) return
        job = viewModelScope.launch {
            val result = try {
                opener.openOrCreate(userId)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                DirectOpenResult.Failed
            }
            when (result) {
                is DirectOpenResult.Opened -> {
                    composerLaunch?.let { launches.post(result.conversationId, it) }
                    _opened.emit(result.conversationId)
                }
                DirectOpenResult.Queued -> toasts.show(strings.queued(), FeedbackToastKind.INFO)
                DirectOpenResult.Failed -> toasts.show(strings.failed(), FeedbackToastKind.ERROR)
            }
        }
    }
}
