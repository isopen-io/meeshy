import Foundation

// MARK: - La loi du déclenchement des réponses suggérées (#22902)

/// **Suggérer peu, et se taire pour une raison NOMMÉE** — miroir à l'identique de
/// `packages/shared/utils/suggested-replies/plan.ts`. Elle ne dépend d'aucun moteur : le
/// plancher et les modèles du système se taisent dans les mêmes situations.
///
/// Elle se tait, dans cet ordre, quand : la fonction est coupée ; la conversation est en
/// lecture seule ; le fil est vide ; le dernier élément est un événement système ou le
/// mien ; il est supprimé ou expiré ; il est chiffré et illisible ici ; il est protégé et
/// pas encore ouvert par ce lecteur ; il n'est pas à l'écran ; le composer n'est pas vide ;
/// on ignore la langue du lecteur ; il touche un sujet sensible ; le groupe est trop
/// grand, ou le message ne s'adresse pas au lecteur (ni mention, ni réponse, ni question).
public enum SuggestedReplyPlanLaw {

    /// Les trois phrases du plancher pour une situation, dans la langue demandée, ou rien.
    public static func floorReplies(for situation: SuggestedReplySituation?, language: String?) -> [SuggestedReply] {
        guard let situation,
              let base = SuggestedReplyText.baseLanguage(language),
              SuggestedReplyCatalog.languages.contains(base) else { return [] }
        return (SuggestedReplyCatalog.phrases[situation.rawValue]?[base] ?? []).compactMap { phrase in
            SuggestedReplyStance(rawValue: phrase.stance).map { SuggestedReply(stance: $0, text: phrase.text) }
        }
    }

    public static func plan(_ input: SuggestedRepliesPlanInput) -> SuggestedRepliesPlan {
        if let reason = silence(before: input) { return .silent(reason) }
        guard let last = input.items.last, let replyLanguage = SuggestedReplyText.baseLanguage(input.readerLanguage) else {
            return .silent(.noLanguage)
        }
        if SuggestedReplySituationClassifier.isSensitive(last.text) { return .silent(.sensitiveTopic) }

        let situation = SuggestedReplySituationClassifier.classify(
            text: last.text,
            kind: last.kind,
            language: last.language ?? replyLanguage
        )
        if input.isGroup, let reason = groupSilence(last: last, situation: situation, input: input) {
            return .silent(reason)
        }
        return .suggest(SuggestedRepliesSuggestion(
            anchorId: last.id,
            replyLanguage: replyLanguage,
            situation: situation,
            floor: floorReplies(for: situation, language: replyLanguage),
            context: SuggestedReplyContextLaw.build(items: input.items, witness: input.witness, now: input.now)
        ))
    }

    // MARK: Les silences, dans l'ordre du web

    private static let questions: Set<SuggestedReplySituation> = [
        .howAreYou, .timeQuestion, .invitation, .placeQuestion, .openQuestion, .yesNoQuestion,
    ]

    /// Les silences qui précèdent la lecture du texte, jusqu'à la langue du lecteur comprise.
    private static func silence(before input: SuggestedRepliesPlanInput) -> SuggestedReplySilenceReason? {
        guard input.enabled else { return .disabled }
        guard !input.readOnly else { return .readOnly }
        guard let last = input.items.last else { return .emptyThread }
        if let reason = lastItemSilence(last, input: input) { return reason }
        guard input.anchorDisplayed else { return .anchorNotDisplayed }
        guard input.composerEmpty else { return .composerNotEmpty }
        guard SuggestedReplyText.baseLanguage(input.readerLanguage) != nil else { return .noLanguage }
        return nil
    }

    private static func lastItemSilence(_ last: SuggestedReplyThreadItem, input: SuggestedRepliesPlanInput) -> SuggestedReplySilenceReason? {
        switch last.role {
        case .system: return .lastIsSystem
        case .me: return .lastIsMine
        case .other: break
        }
        if last.deleted || SuggestedReplyContextLaw.isExpired(last, now: input.now) { return .lastUnavailable }
        if last.endToEnd && !input.witness.decrypted.contains(last.id) { return .lastUnreadableE2EE }
        if !SuggestedReplyContextLaw.isAdmitted(last, witness: input.witness, now: input.now) { return .lastUnopenedProtected }
        return nil
    }

    private static func groupSilence(
        last: SuggestedReplyThreadItem,
        situation: SuggestedReplySituation?,
        input: SuggestedRepliesPlanInput
    ) -> SuggestedReplySilenceReason? {
        if (input.activeMembers ?? 0) > SuggestedReplyCatalog.groupMembers { return .groupTooLarge }
        let asked = situation.map { questions.contains($0) } ?? false
        return last.addressesMe || asked ? nil : .groupNotAddressed
    }
}
