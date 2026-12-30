package me.meeshy.app

import com.google.common.truth.Truth.assertWithMessage
import java.io.File
import org.junit.Test

/**
 * #26785 : une surface qui lit le cache des conversations hors de la liste peut nommer un chat protégé. Chaque lieu qui le
 * lit figure ici avec sa raison ; une lecture nouvelle, ou un lieu qui perd sa garde, tombe.
 */
class ProtectedChatSourceGuardTest {

    /** [guard] : ce que le fichier doit contenir pour que [reason] reste vraie. */
    private class Read(val count: Int, val reason: String, val guard: String? = null)

    private val allowed = mapOf(
        // Hors de l'app : aucun chat protégé.
        "DeepLinkDispatcher.kt" to Read(1, "« la plus récente » passe les chats protégés", "locks.unprotected(conversations.recentCachedConversations())"),
        "LauncherShortcuts.kt" to Read(1, "les raccourcis de l'icône filtrent ce qu'ils lisent", "locks.unprotected(cached)"),
        "WidgetEntryPoint.kt" to Read(1, "les widgets n'en montrent aucun", "conversationLocks().unprotected("),
        "WidgetRepaintInitializer.kt" to Read(1, "la présence des seuls pairs affichés", "locks.unprotected("),
        "MarkReadWidgetAction.kt" to Read(1, "la coche du widget s'arrête avant de lire", "if (isProtected(conversationId)) return Outcome.PROTECTED"),
        "CallLinkConfirmationViewModel.kt" to Read(1, "un lien d'appel mène au code avant de lire", "if (sendsToItsCode(request.conversationId)) return"),
        // Dans l'app : ce qui se nomme passe par les verrous.
        "FriendRowSignalsViewModel.kt" to Read(1, "la série d'un chat protégé se tait", "sources.locks.unprotected(conversations)"),
        "CommunityAddChannelViewModel.kt" to Read(1, "un chat du Kernel ne se propose pas", "locks.nameable("),
        "ShareRecipientSources.kt" to Read(1, "l'annuaire du partage filtre pour lui (ShareRecipientRepository)"),
        "ShareRecipientRepository.kt" to Read(1, "un chat du Kernel ne se propose pas", "locks.nameable(conversations)"),
        "GlobalSearchRepository.kt" to Read(1, "la recherche retire les chats protégés", "shelter.isPutAway("),
        "CallPeerVisualResolver.kt" to Read(1, "un groupe du Kernel ne prête pas sa photo", "it.isDirect || inKernel"),
        "CallFrameTextsResolver.kt" to Read(1, "un groupe du Kernel ne prête pas son nom", "privacy"),
        "GroupCallNameSource.kt" to Read(2, "l'écran d'appel tait le nom qu'il en reçoit (CallShownNames)"),
        "KernelChatShelf.kt" to Read(1, "le Kernel ouvert montre ses propres chats"),
        "ConversationOpener.kt" to Read(1, "ouvrir un fil passe par sa porte (ChatLockGate)"),
        // Rien qui dise de quel chat il s'agit.
        "SyncPillSources.kt" to Read(1, "le genre du chat seulement ; la frappe d'un chat protégé se tait", "locks.sealsContentOf(conversationId)"),
        "ShareLinkEntryModule.kt" to Read(1, "les identifiants : en suis-je déjà membre"),
        "KernelChatsDoorView.kt" to Read(1, "ce chat est-il encore actif"),
        "ConversationOptionsViewModel.kt" to Read(1, "les étiquettes déjà posées, sans dire où"),
        "CallCaptionsCapability.kt" to Read(1, "le régime de chiffrement"),
        "CallDeclineMessenger.kt" to Read(1, "le régime de chiffrement"),
        "OutboxPlaintextAdmission.kt" to Read(1, "le régime de chiffrement"),
        "ConversationOptimisticRemoval.kt" to Read(1, "de quoi annuler un retrait"),
        "ConversationRepository.kt" to Read(1, "le nombre de non-lus de chaque chat, sans nom"),
    )

    private val root: File by lazy {
        var dir: File? = File(".").canonicalFile
        while (dir != null && !File(dir, "gradle/libs.versions.toml").isFile) dir = dir.parentFile
        checkNotNull(dir) { "racine apps/android introuvable" }
    }

    private val sources: Map<String, List<File>> by lazy {
        (listOf(File(root, "app"), File(root, "sdk-core")) + File(root, "feature").listFiles().orEmpty())
            .flatMap { File(it, "src/main/kotlin").walkTopDown() }
            .filter { it.extension == "kt" }
            .groupBy { it.name }
    }

    private fun readsOf(file: File): Int =
        file.readLines().sumOf { line -> READ.findAll(line.replace(DECLARATION, "")).count() }

    @Test
    fun `chaque lecture du cache des conversations est connue, avec sa raison`() {
        val found = sources.mapValues { (_, files) -> files.sumOf(::readsOf) }.filterValues { it > 0 }

        assertWithMessage("lectures du cache des conversations : une nouvelle surface passe par les verrous, puis s'inscrit ici")
            .that(found).containsExactlyEntriesIn(allowed.mapValues { it.value.count })
    }

    @Test
    fun `chaque lieu garde le verrou que sa raison annonce`() {
        allowed.forEach { (name, read) ->
            val guard = read.guard ?: return@forEach
            assertWithMessage("$name — ${read.reason}").that(sources.getValue(name).joinToString("\n") { it.readText() }).contains(guard)
        }
    }

    private companion object {
        private const val NAMES = "(recentCachedConversations|cachedConversations|cachedById)"
        val READ = Regex("""\b$NAMES\(""")
        val DECLARATION = Regex("""\bfun $NAMES\(""")
    }
}
