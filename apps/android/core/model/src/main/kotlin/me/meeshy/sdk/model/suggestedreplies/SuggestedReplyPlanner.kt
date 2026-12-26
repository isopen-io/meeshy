package me.meeshy.sdk.model.suggestedreplies

/**
 * La loi du déclenchement (#22902), miroir de `packages/shared/utils/suggested-replies/plan.ts` : se taire, pour la PREMIÈRE
 * raison qui s'applique et dans le même ordre que les deux autres plateformes, ou ancrer une suggestion sur le dernier
 * message reçu, avec son plancher et son contexte.
 */
public object SuggestedReplyPlanner {

    private val QUESTIONS: Set<SuggestedReplySituation> = setOf(
        SuggestedReplySituation.HowAreYou,
        SuggestedReplySituation.TimeQuestion,
        SuggestedReplySituation.Invitation,
        SuggestedReplySituation.PlaceQuestion,
        SuggestedReplySituation.OpenQuestion,
        SuggestedReplySituation.YesNoQuestion,
    )

    public fun plan(input: SuggestedRepliesPlanInput): SuggestedRepliesPlan {
        silence(input)?.let { return SuggestedRepliesPlan.Silent(it) }
        val last = input.items.last()
        val replyLanguage = SuggestedReplyText.baseLanguage(input.readerLanguage)
            ?: return SuggestedRepliesPlan.Silent(SuggestedReplySilenceReason.NoLanguage)
        if (SuggestedReplySituations.isSensitive(last.text)) return SuggestedRepliesPlan.Silent(SuggestedReplySilenceReason.SensitiveTopic)
        val situation = SuggestedReplySituations.classify(last.text, last.kind, last.language ?: replyLanguage)
        if (input.isGroup) {
            if (input.activeMembers > SuggestedReplyCatalog.GROUP_MEMBERS) {
                return SuggestedRepliesPlan.Silent(SuggestedReplySilenceReason.GroupTooLarge)
            }
            if (!last.addressesMe && situation !in QUESTIONS) {
                return SuggestedRepliesPlan.Silent(SuggestedReplySilenceReason.GroupNotAddressed)
            }
        }
        return SuggestedRepliesPlan.Suggest(
            anchorId = last.id,
            replyLanguage = replyLanguage,
            situation = situation,
            floor = SuggestedReplyFloor.of(situation, replyLanguage),
            context = SuggestedReplyContexts.build(input.items, input.witness, input.now),
        )
    }

    private fun silence(input: SuggestedRepliesPlanInput): SuggestedReplySilenceReason? {
        val last = input.items.lastOrNull()
        return when {
            !input.enabled -> SuggestedReplySilenceReason.Disabled
            input.readOnly -> SuggestedReplySilenceReason.ReadOnly
            last == null -> SuggestedReplySilenceReason.EmptyThread
            last.role == SuggestedReplyRole.System -> SuggestedReplySilenceReason.LastIsSystem
            last.role == SuggestedReplyRole.Me -> SuggestedReplySilenceReason.LastIsMine
            last.deleted || SuggestedReplyContexts.isExpired(last, input.now) -> SuggestedReplySilenceReason.LastUnavailable
            last.endToEnd && last.id !in input.witness.decrypted -> SuggestedReplySilenceReason.LastUnreadableEndToEnd
            !SuggestedReplyContexts.isAdmitted(last, input.witness, input.now) -> SuggestedReplySilenceReason.LastUnopenedProtected
            !input.anchorDisplayed -> SuggestedReplySilenceReason.AnchorNotDisplayed
            !input.composerEmpty -> SuggestedReplySilenceReason.ComposerNotEmpty
            else -> null
        }
    }
}
