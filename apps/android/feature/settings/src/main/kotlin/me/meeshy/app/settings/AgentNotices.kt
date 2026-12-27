package me.meeshy.app.settings

import android.content.Context
import androidx.annotation.StringRes
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Inject
import me.meeshy.feature.settings.R
import me.meeshy.sdk.model.agent.AgentGestureOutcome
import me.meeshy.sdk.model.feedback.FeedbackToastKind

/** Ce qu'un geste sur l'agent a donné, dit une fois : la cause d'un refus, ou l'échange oublié. */
enum class AgentNotice(@StringRes val message: Int, val kind: FeedbackToastKind = FeedbackToastKind.ERROR) {
    OFFLINE(R.string.agent_error_offline),
    NOT_ACTIVATED(R.string.agent_error_not_activated),
    NOT_TURNED_OFF(R.string.agent_error_not_turned_off),
    NOT_FORGOTTEN(R.string.agent_error_not_forgotten),
    POLICY_CHANGED(R.string.agent_error_policy_changed),
    BUSY(R.string.agent_error_busy),
    TOO_MANY(R.string.agent_error_too_many),
    NOT_SAVED(R.string.agent_error_not_saved),
    FORGOTTEN(R.string.agent_forget_done, FeedbackToastKind.SUCCESS),
    ;

    companion object {
        /** La cause d'un changement refusé ; « rien n'a été activé » ne se dit que d'une activation. */
        fun ofRefusal(outcome: AgentGestureOutcome): AgentNotice = when (outcome) {
            AgentGestureOutcome.Busy -> BUSY
            AgentGestureOutcome.TooManyRequests -> TOO_MANY
            else -> NOT_SAVED
        }
    }
}

/** Les mots des avis, derrière une couture pour que le ViewModel reste testable sans Android. */
interface AgentNoticeStrings {
    fun text(notice: AgentNotice): String
}

internal class AndroidAgentNoticeStrings @Inject constructor(
    @ApplicationContext private val context: Context,
) : AgentNoticeStrings {
    override fun text(notice: AgentNotice): String = context.getString(notice.message)
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class AgentNoticeStringsModule {
    @Binds
    abstract fun bind(impl: AndroidAgentNoticeStrings): AgentNoticeStrings
}
