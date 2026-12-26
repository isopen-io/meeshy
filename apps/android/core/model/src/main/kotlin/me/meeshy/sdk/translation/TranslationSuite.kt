package me.meeshy.sdk.translation

import me.meeshy.sdk.lang.LanguageCodeNormalizer

/**
 * **La marque d'une suite de messages (lois 3 et 4, #26433).** Une suite est le groupe de messages consécutifs d'une même
 * personne ; elle porte UNE marque. Miroir de `packages/shared/utils/translation-suite.ts`, qui fait foi (vecteurs
 * `translation-suite.vectors.json`).
 *
 * Le porteur est le dernier membre qui a une action, demandes comprises. La marque dit la sienne, sauf quand un autre membre
 * a échoué et que rien ne court ni n'attend le réseau dans la suite : elle dit alors « Réessayer », parle de ce membre et ne
 * relance que lui. L'hôte remet [TranslationAction.None] pour un message protégé, voilé ou supprimé.
 */
object TranslationSuite {

    data class Member(val id: String, val action: TranslationAction)

    /** [about] : le membre dont la marque parle ; lui seul se relance et s'explique quand ce n'est pas le porteur. */
    data class Mark(val bearer: String, val about: String, val action: TranslationAction)

    /** [members] : les membres dans l'ordre du fil. */
    fun mark(members: List<Member>): Mark? {
        val shown = members.filter { it.action != TranslationAction.None }
        val bearer = shown.lastOrNull() ?: return null
        val isUnderWay = shown.any { it.state == TranslationAction.State.PENDING || it.state == TranslationAction.State.WAITING }
        val failed = if (isUnderWay) null else shown.lastOrNull { it.state == TranslationAction.State.FAILED }
        val about = failed ?: bearer
        return Mark(bearer = bearer.id, about = about.id, action = about.action)
    }

    /**
     * Ce membre suit-il le toucher de la marque ? [tapped] : la langue demandée ; `null` : « Voir l'original ». Chacun prend
     * la version que sa PROPRE action propose ; l'original se rend à qui est traduit, et retire le choix de qui attend
     * encore. Un message que le lecteur sait lire ne bouge pas.
     */
    fun follows(action: TranslationAction, isChosen: Boolean, tapped: String?): Boolean = when (action) {
        TranslationAction.None -> false
        TranslationAction.ShowOriginal -> tapped == null
        is TranslationAction.Translate ->
            if (tapped == null) isChosen else LanguageCodeNormalizer.normalizeForDedup(action.language) == LanguageCodeNormalizer.normalizeForDedup(tapped)
    }

    private val Member.state: TranslationAction.State? get() = (action as? TranslationAction.Translate)?.state
}
