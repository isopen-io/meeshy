package me.meeshy.core.kernel.screen

import me.meeshy.core.kernel.service.KernelAttemptRow

/**
 * Ce que le journal du Kernel raconte (#21623, miroir de `KernelJournalEvent` d'iOS), d'après le type que sert la
 * passerelle, dont un test refuse tout type qu'elle écrit et que cette liste ne nomme pas (#26548). Un type inconnu de cette
 * version se dit d'un mot neutre ; un type absent laisse la ligne sans nom.
 */
public enum class KernelJournalEvent(private val kind: String?) {
    OPENED("KERNEL_UNLOCKED"),
    OPEN_FAILED("KERNEL_UNLOCK_FAILED"),
    OPEN_INTERRUPTED("KERNEL_UNLOCK_INTERRUPTED"),
    INTERRUPTED_NOTICE("KERNEL_INTERRUPTED_NOTICE"),
    PAUSED("KERNEL_LOCKED"),
    CREATED("KERNEL_CREATED"),
    CODE_CHANGED("KERNEL_CODE_CHANGED"),
    FOLDER_CODE_CHANGED("KERNEL_CATEGORY_CODE_CHANGED"),
    DEPOSIT_SETTING_CHANGED("KERNEL_DEPOSIT_SETTING_CHANGED"),
    ERASED("KERNEL_DESTROYED"),
    ERASED_BY_OWNER("KERNEL_DESTROYED_BY_OWNER"),
    ERASURE_BLOCKED("KERNEL_DESTROY_PASSWORD_BLOCKED"),
    UNKNOWN(null),
    ;

    /** Une pause, un effacement, un avis envoyé ou une ouverture interrompue (#26124) n'a ni réussi ni échoué ; l'issue d'un type inconnu ne se devine pas. */
    public val hasOutcome: Boolean
        get() = when (this) {
            OPEN_INTERRUPTED, INTERRUPTED_NOTICE, PAUSED, ERASED, ERASED_BY_OWNER, UNKNOWN -> false
            OPENED, OPEN_FAILED, CREATED, CODE_CHANGED, FOLDER_CODE_CHANGED, DEPOSIT_SETTING_CHANGED, ERASURE_BLOCKED -> true
        }

    public companion object {
        public fun of(kind: String?): KernelJournalEvent? =
            if (kind == null) null else entries.firstOrNull { it.kind == kind } ?: UNKNOWN
    }
}

public enum class KernelJournalOutcome { SUCCEEDED, FAILED }

public object KernelJournalLaw {

    /** L'issue d'une ligne ; `null` quand rien n'a réussi ni échoué. */
    public fun outcome(row: KernelAttemptRow): KernelJournalOutcome? = when {
        KernelJournalEvent.of(row.kind)?.hasOutcome == false -> null
        row.success -> KernelJournalOutcome.SUCCEEDED
        else -> KernelJournalOutcome.FAILED
    }

    /** N13 — sous la date : le lieu, l'IP partielle, l'appareil lisible, dans cet ordre et sans les absents. */
    public fun place(row: KernelAttemptRow): String =
        listOfNotNull(row.location, row.ip, row.device?.let(::device)).filter { it.isNotBlank() }.joinToString(" · ")

    /**
     * L'appareil d'une ligne (#24492, miroir de `KernelJournalDevice` d'iOS). La passerelle sert un libellé prêt à lire
     * (« iPhone 14 Pro · iOS 18.2 · Meeshy 3.4 ») : il se montre tel quel. Une ligne d'avant ne garde que l'agent brut, qui ne
     * porte pas le modèle : on en dit l'app et le système, jamais plus.
     */
    public fun device(served: String): String = if (RAW_AGENT.containsMatchIn(served)) reading(served) else served

    private fun reading(agent: String): String {
        val label = listOfNotNull(APPS.nameIn(agent), SYSTEMS.nameIn(agent)).joinToString(" · ")
        return label.ifEmpty { agent }
    }

    /** Un agent brut commence toujours par « produit/version ». */
    private val RAW_AGENT = Regex("""^[^\s/]+/\d""")

    private fun List<Pair<String, String>>.nameIn(agent: String): String? = firstOrNull { (mark, _) -> mark in agent }?.second

    /** L'ordre compte : un Android dit aussi « Linux », un iPhone « like Mac OS X ». */
    private val SYSTEMS = listOf(
        "iPhone" to "iPhone", "iPad" to "iPad", "Android" to "Android", "okhttp" to "Android", "Macintosh" to "Mac",
        "Darwin" to "iOS", "Windows" to "Windows", "Linux" to "Linux",
    )

    /** L'ordre compte : Edge et Opera disent aussi « Chrome », et Chrome « Safari ». */
    private val APPS = listOf(
        "Meeshy" to "Meeshy", "Edg" to "Edge", "OPR/" to "Opera", "Firefox/" to "Firefox", "FxiOS/" to "Firefox",
        "Chrome/" to "Chrome", "CriOS/" to "Chrome", "Safari/" to "Safari",
    )
}
