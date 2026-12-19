package me.meeshy.app.contacts

import android.content.Context
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import me.meeshy.feature.contacts.R
import me.meeshy.sdk.model.friend.EmailInvitationRefusal
import javax.inject.Inject

/** Les libellés des toasts de Découvrir, derrière une couture pour que le ViewModel reste testable sans Android. */
interface DiscoverStrings {
    fun inviteSent(email: String): String

    /** La phrase d'un refus d'invitation par e-mail, une par cause ([EmailInvitationRefusal.OTHER] : le message générique). */
    fun inviteRefused(refusal: EmailInvitationRefusal): String
    fun smsUnavailable(): String
}

internal class AndroidDiscoverStrings @Inject constructor(
    @ApplicationContext private val context: Context,
) : DiscoverStrings {
    override fun inviteSent(email: String): String = context.getString(R.string.contacts_discover_invite_sent, email)
    override fun inviteRefused(refusal: EmailInvitationRefusal): String = context.getString(refusalText(refusal))
    override fun smsUnavailable(): String = context.getString(R.string.contacts_discover_sms_unavailable)
}

/** La ressource de chaque refus ; `when` exhaustif : une cause nouvelle ne compile pas sans sa phrase. */
internal fun refusalText(refusal: EmailInvitationRefusal): Int = when (refusal) {
    EmailInvitationRefusal.INVALID_ADDRESS -> R.string.contacts_invite_error_invalid_address
    EmailInvitationRefusal.ALREADY_MEMBER -> R.string.contacts_invite_error_already_member
    EmailInvitationRefusal.OPTED_OUT -> R.string.contacts_invite_error_opted_out
    EmailInvitationRefusal.RATE_LIMITED -> R.string.contacts_invite_error_rate_limited
    EmailInvitationRefusal.SERVICE_UNAVAILABLE -> R.string.contacts_invite_error_service_unavailable
    EmailInvitationRefusal.EMAIL_NOT_VERIFIED -> R.string.contacts_invite_error_email_not_verified
    EmailInvitationRefusal.OFFLINE -> R.string.contacts_invite_error_offline
    EmailInvitationRefusal.OTHER -> R.string.contacts_discover_email_error
}

@Module
@InstallIn(SingletonComponent::class)
internal abstract class DiscoverStringsModule {
    @Binds
    abstract fun bind(impl: AndroidDiscoverStrings): DiscoverStrings
}
