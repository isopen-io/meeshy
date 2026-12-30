package me.meeshy.app.calls

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import me.meeshy.sdk.lock.ConversationLockStore
import me.meeshy.sdk.lock.InMemoryConversationLockStore
import me.meeshy.sdk.lock.isInKernel
import me.meeshy.sdk.lock.mayBeInKernel
import me.meeshy.sdk.lock.nameChanges
import me.meeshy.sdk.model.call.CallRecord
import me.meeshy.sdk.model.call.group.GroupCallTitle
import me.meeshy.ui.R as UiR

/**
 * Ce qu'un appel dit de sa conversation, hors d'elle (#26800, miroir de `KernelConversationProbing` d'iOS). Un chat rangé
 * dans le Kernel n'a de nom sur aucun écran d'appel ; les personnes gardent le leur.
 */
@Singleton
class CallNamePrivacy internal constructor(
    private val locks: ConversationLockStore,
    /** Émet aussitôt, puis chaque fois qu'un chat est protégé, rangé ou rendu. */
    val changes: Flow<Unit>,
    private val neutralName: () -> String,
) {
    @Inject
    constructor(locks: ConversationLockStore, @ApplicationContext context: Context) :
        this(locks, locks.nameChanges, { context.getString(UiR.string.conversation_protected_name) })

    fun isInKernel(conversationId: String): Boolean = locks.isInKernel(conversationId)

    /** Tout chat à code : ce qui s'y dit, et le nom d'un groupe qui sonne, ne se lisent que chez lui. */
    fun isProtected(conversationId: String): Boolean = conversationId.isNotBlank() && locks.isLockedOrUnknown(conversationId)

    /** Une ligne du journal : quand, dans quel sens, combien de temps. Ni avec qui, ni dans quel chat. */
    fun shown(record: CallRecord): CallRecord =
        if (isInKernel(record.conversationId)) record.unnamed(neutralName()) else record

    /** Trouver un appel en tapant « Famille » dirait de quel chat il s'agit. */
    fun searchable(records: List<CallRecord>): List<CallRecord> = records.filterNot { isInKernel(it.conversationId) }

    /** L'appel tel que son écran le montre. */
    fun onScreen(config: CallConfig): CallConfig {
        val silencesGroup = config.isNamedAfterItsGroup && isInKernel(config.conversationId)
        return config.copy(
            peerName = if (silencesGroup) neutralName() else config.peerName,
            groupTitle = config.groupTitle.takeUnless { isProtected(config.conversationId) },
        )
    }

    /** Le nom que prend l'appel une fois son premier correspondant parti. */
    fun shown(title: GroupCallTitle, conversationId: String): GroupCallTitle =
        if (title is GroupCallTitle.Group && isInKernel(conversationId)) GroupCallTitle.Group(neutralName()) else title

    /** Le nom d'un groupe, tel que l'en-tête, la pilule et les photos le montrent ; `null` : il garde le sien. */
    fun neutralGroupName(conversationId: String): String? = neutralName().takeIf { isInKernel(conversationId) }

    /** Les notifications de l'appel et le système se lisent sans code : le chat s'y tait, tête-à-tête compris. */
    fun isSilentOutside(conversationId: String): Boolean = locks.mayBeInKernel(conversationId)

    fun outsideApp(name: String, conversationId: String): String = if (isSilentOutside(conversationId)) neutralName() else name

    companion object {
        /** Aucun chat rangé, aucun code. */
        val None = CallNamePrivacy(InMemoryConversationLockStore(), flowOf(Unit)) { "" }
    }
}

/** Le nom reçu est celui du groupe, pas d'une personne : lancé ou rejoint depuis son fil, l'appel ne connaît pas d'appelant. */
internal val CallConfig.isNamedAfterItsGroup: Boolean
    get() = isGroupConversation && (isOutgoing || peerId.isBlank())
