package me.meeshy.core.kernel.screen

import me.meeshy.core.kernel.service.KernelCategory

/** Un écran de l'assistant. [OwnCodesPending] : le Kernel existe, des codes de dossier n'ont pas pu être posés. */
public sealed interface KernelSetupStep {
    public data object Welcome : KernelSetupStep
    public data object CodeKind : KernelSetupStep
    public data object CreateCode : KernelSetupStep
    public data object ConfirmCode : KernelSetupStep
    public data object Consent : KernelSetupStep
    public data object Categories : KernelSetupStep
    public data class CategoryCode(val category: KernelCategory) : KernelSetupStep
    public data class CategoryConfirm(val category: KernelCategory) : KernelSetupStep
    public data object Creating : KernelSetupStep
    public data object Ready : KernelSetupStep
    public data object Interrupted : KernelSetupStep
    public data object OwnCodesPending : KernelSetupStep
}

/**
 * L'assistant de création du Kernel (N0 → N2d), miroir de `KernelSetupFlow` d'iOS : une décision par écran, cinq étapes
 * numérotées, retour sans perte. Aucune erreur de confirmation ni de création ne compte comme un échec : le Kernel
 * n'existe pas encore. Les codes ne vivent qu'ici, en mémoire, et s'effacent dès la création.
 */
public data class KernelSetupFlow(
    val step: KernelSetupStep = KernelSetupStep.Welcome,
    val introPage: KernelIntroPage = KernelIntroPage.PURPOSE,
    val kind: KernelCodeKind = KernelCodeKind.ALPHANUMERIC,
    val code: String? = null,
    val draft: String = "",
    val acceptedNoRecovery: Boolean = false,
    val ownCode: Set<KernelCategory> = emptySet(),
    val categoryCodes: Map<KernelCategory, String> = emptyMap(),
    val mismatch: Boolean = false,
    /** Les dossiers dont le code propre est effectivement posé. */
    val appliedOwn: Int = 0,
    private val pendingCategoryCode: String? = null,
) {
    public val stepNumber: Int?
        get() = when (step) {
            KernelSetupStep.CodeKind -> 1
            KernelSetupStep.CreateCode -> 2
            KernelSetupStep.ConfirmCode -> 3
            KernelSetupStep.Consent -> 4
            KernelSetupStep.Categories, is KernelSetupStep.CategoryCode, is KernelSetupStep.CategoryConfirm, KernelSetupStep.Interrupted -> TOTAL_STEPS
            KernelSetupStep.Welcome, KernelSetupStep.Creating, KernelSetupStep.Ready, KernelSetupStep.OwnCodesPending -> null
        }

    public val canGoBack: Boolean get() = stepNumber != null

    public fun start(): KernelSetupFlow = on(KernelSetupStep.Welcome) { copy(step = KernelSetupStep.CodeKind) }

    public fun showIntroPage(page: KernelIntroPage): KernelSetupFlow = on(KernelSetupStep.Welcome) { copy(introPage = page) }

    /** Le bouton de la présentation : la page suivante, ou la création depuis la dernière. */
    public fun continueIntro(): KernelSetupFlow = introPage.next?.let(::showIntroPage) ?: start()

    public fun chooseKind(newKind: KernelCodeKind): KernelSetupFlow =
        if (newKind == kind) this else copy(kind = newKind, draft = "", code = null)

    public fun continueFromKind(): KernelSetupFlow = on(KernelSetupStep.CodeKind) { copy(step = KernelSetupStep.CreateCode) }

    public fun typed(text: String): KernelSetupFlow = on(KernelSetupStep.CreateCode) { copy(draft = text) }

    public fun checklist(personalWords: List<String>): KernelCodeChecklist = KernelCodeChecklist.evaluate(draft, kind, personalWords)

    /** Le code tapé passe à la confirmation s'il respecte toutes les règles ; sinon rien ne bouge. */
    public fun submitCode(personalWords: List<String>): KernelSetupFlow = on(KernelSetupStep.CreateCode) {
        if (checklist(personalWords).passes) copy(code = draft, mismatch = false, step = KernelSetupStep.ConfirmCode) else this
    }

    /** Un code différent LAISSE sur la confirmation (#23918) : on retape, sans repartir du premier code. */
    public fun confirm(entered: String): KernelSetupFlow = on(KernelSetupStep.ConfirmCode) {
        if (entered == code) copy(mismatch = false, step = KernelSetupStep.Consent) else copy(mismatch = true)
    }

    public fun restart(): KernelSetupFlow = copy(code = null, draft = "", mismatch = false, step = KernelSetupStep.CreateCode)

    public fun accept(accepted: Boolean): KernelSetupFlow = copy(acceptedNoRecovery = accepted)

    public fun acceptConsent(): KernelSetupFlow = on(KernelSetupStep.Consent) {
        if (acceptedNoRecovery) copy(step = KernelSetupStep.Categories) else this
    }

    public fun toggle(category: KernelCategory): KernelSetupFlow = on(KernelSetupStep.Categories) {
        if (category in ownCode) copy(ownCode = ownCode - category, categoryCodes = categoryCodes - category) else copy(ownCode = ownCode + category)
    }

    public fun skipCategories(): KernelSetupFlow = on(KernelSetupStep.Categories) {
        copy(ownCode = emptySet(), categoryCodes = emptyMap(), step = KernelSetupStep.Creating)
    }

    public fun finishCategories(): KernelSetupFlow = on(KernelSetupStep.Categories) { toNextFolder() }

    /** Pourquoi le code propre d'un dossier est refusé : la même règle que tout code du Kernel. */
    public fun categoryRejection(entered: String): KernelCodeRejection? = KernelCodeRule.rejection(entered)

    public fun submitCategoryCode(entered: String): KernelSetupFlow {
        val asked = step as? KernelSetupStep.CategoryCode ?: return this
        if (categoryRejection(entered) != null) return this
        return copy(pendingCategoryCode = entered, mismatch = false, step = KernelSetupStep.CategoryConfirm(asked.category))
    }

    public fun confirmCategoryCode(entered: String): KernelSetupFlow {
        val category = (step as? KernelSetupStep.CategoryConfirm ?: return this).category
        if (entered != pendingCategoryCode) {
            return copy(mismatch = true, pendingCategoryCode = null, step = KernelSetupStep.CategoryCode(category))
        }
        return copy(categoryCodes = categoryCodes + (category to entered), pendingCategoryCode = null, mismatch = false).toNextFolder()
    }

    public fun creationFailed(): KernelSetupFlow = on(KernelSetupStep.Creating) { copy(step = KernelSetupStep.Interrupted) }

    public fun retry(): KernelSetupFlow = on(KernelSetupStep.Interrupted) { copy(step = KernelSetupStep.Creating) }

    /**
     * Le Kernel existe : son code s'efface. Les codes de dossier pas encore posés ([remaining]) restent, et l'assistant
     * le dit — jamais un « prêt » qui mentirait.
     */
    public fun created(remaining: Map<KernelCategory, String> = emptyMap(), applied: Int = 0): KernelSetupFlow {
        if (step != KernelSetupStep.Creating && step != KernelSetupStep.OwnCodesPending) return this
        return copy(
            code = null,
            draft = "",
            pendingCategoryCode = null,
            categoryCodes = remaining,
            appliedOwn = appliedOwn + applied,
            step = if (remaining.isEmpty()) KernelSetupStep.Ready else KernelSetupStep.OwnCodesPending,
        )
    }

    /** « Garder le code du Kernel » : ces dossiers héritent, et on le sait. */
    public fun abandonOwnCodes(): KernelSetupFlow = on(KernelSetupStep.OwnCodesPending) {
        copy(ownCode = ownCode - categoryCodes.keys, categoryCodes = emptyMap(), step = KernelSetupStep.Ready)
    }

    public fun back(): KernelSetupFlow = when (val current = step) {
        // La présentation ne montre aucun code : celui qu'on avait choisi ne l'y attend pas.
        KernelSetupStep.CodeKind -> KernelSetupFlow(introPage = introPage, kind = kind)
        KernelSetupStep.CreateCode -> copy(mismatch = false, step = KernelSetupStep.CodeKind)
        KernelSetupStep.ConfirmCode, KernelSetupStep.Consent -> copy(mismatch = false, draft = code ?: draft, step = KernelSetupStep.CreateCode)
        KernelSetupStep.Categories -> copy(mismatch = false, step = KernelSetupStep.Consent)
        is KernelSetupStep.CategoryCode, KernelSetupStep.Interrupted -> copy(mismatch = false, step = KernelSetupStep.Categories)
        is KernelSetupStep.CategoryConfirm ->
            copy(mismatch = false, pendingCategoryCode = null, step = KernelSetupStep.CategoryCode(current.category))
        KernelSetupStep.Welcome, KernelSetupStep.Creating, KernelSetupStep.Ready, KernelSetupStep.OwnCodesPending -> this
    }

    /** Quitter le Kernel : rien n'est gardé de ce qui n'est pas encore créé ; une création en vol et des codes à poser restent. */
    public fun pageLeft(): KernelSetupFlow = when (step) {
        KernelSetupStep.Creating, KernelSetupStep.OwnCodesPending, KernelSetupStep.Ready -> this
        else -> KernelSetupFlow()
    }

    private inline fun on(expected: KernelSetupStep, change: KernelSetupFlow.() -> KernelSetupFlow): KernelSetupFlow =
        if (step == expected) change() else this

    private fun toNextFolder(): KernelSetupFlow {
        val missing = KernelCategory.entries.firstOrNull { it in ownCode && it !in categoryCodes }
        return copy(step = missing?.let(KernelSetupStep::CategoryCode) ?: KernelSetupStep.Creating)
    }

    /** Un journal ou un rapport d'erreur ne lit aucun code. */
    override fun toString(): String = "KernelSetupFlow($step)"

    public companion object {
        public const val TOTAL_STEPS: Int = 5
    }
}
