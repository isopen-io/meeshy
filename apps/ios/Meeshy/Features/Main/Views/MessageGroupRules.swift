import Foundation
import MeeshySDK

/// Règle pure du groupe de rangées (Script/Focal, #3919) : à partir de la
/// chronologie du store, remonte tant que le message précédent CONTINUE le
/// groupe (`MessageRowGrouping`, même règle que `isFirstInGroup`/`isLastInGroup`).
enum MessageGroupRules {
    /// Les records (ordre : du dernier vers le plus ancien) du groupe qui se
    /// TERMINE à `lastIndex` dans `messages`.
    static func members(endingAt lastIndex: Int, in messages: [MessageRecord]) -> [MessageRecord] {
        guard messages.indices.contains(lastIndex) else { return [] }
        var members = [messages[lastIndex]]
        var index = lastIndex
        while index > 0, continues(messages[index - 1], messages[index]) {
            members.append(messages[index - 1])
            index -= 1
        }
        return members
    }

    /// Les records (ordre du fil : l'en-tête d'abord) du bloc qui COMMENCE à
    /// `headIndex` — ceux que l'en-tête nomme à l'appui long (#24913).
    static func members(startingAt headIndex: Int, in messages: [MessageRecord]) -> [MessageRecord] {
        guard messages.indices.contains(headIndex) else { return [] }
        var end = headIndex
        while end + 1 < messages.count, continues(messages[end], messages[end + 1]) { end += 1 }
        return Array(messages[headIndex...end])
    }

    /// Les messages de la suite qui contient celui-ci, dans l'ordre du fil ; vide quand il n'y est plus (#26427).
    static func suite(around messageId: String, in messages: [MeeshyMessage]) -> [String] {
        guard let index = messages.firstIndex(where: { $0.id == messageId }) else { return [] }
        let opensASuite = { (position: Int) -> Bool in
            position == 0 || MessageDayGrouping.isGroupHead(
                previous: MessageRowGrouping.candidate(of: messages[position - 1]), current: MessageRowGrouping.candidate(of: messages[position]))
        }
        var lower = index
        while !opensASuite(lower) { lower -= 1 }
        var upper = index
        while upper + 1 < messages.count, !opensASuite(upper + 1) { upper += 1 }
        return messages[lower...upper].map(\.id)
    }

    /// **Le porteur des drapeaux du groupe** (#24663) : le DERNIER membre
    /// TRADUISIBLE du groupe, jamais le dernier tout court. Un groupe qui finit
    /// par un sticker, un emoji seul ou un média sans texte garde ainsi ses
    /// drapeaux sur le message qui a quelque chose à traduire. C'est l'élection de `TranslationSuite` (#26433), lue
    /// depuis une rangée : la suite ne se parcourt que jusqu'au premier membre qui la prend.
    static func carriesGroupLanguageFlags(
        at index: Int,
        in messages: [MessageRecord],
        isTranslatable: (MessageRecord) -> Bool
    ) -> Bool {
        guard messages.indices.contains(index), isTranslatable(messages[index]) else { return false }
        var next = index + 1
        while next < messages.count, continues(messages[next - 1], messages[next]) {
            if isTranslatable(messages[next]) { return false }
            next += 1
        }
        return true
    }

    /// Les index de la SUITE d'un même auteur, le même jour, autour de `index`
    /// — un message supprimé ou système compris, contrairement au groupe
    /// affiché. C'est la portée qu'un changement de `index` peut redessiner :
    /// une suppression fait de son successeur une tête de groupe (#24664), une
    /// traduction ou une arrivée déplace le porteur des drapeaux (#24663).
    ///
    /// Le silence de trois minutes (#25144) rompt le groupe AFFICHÉ, pas cette
    /// portée — volontairement : elle reste un sur-ensemble de toute suite que
    /// la loi peut former. Redessiner une rangée de trop ne coûte qu'un rendu ;
    /// en manquer une laisse un avatar ou un drapeau à la mauvaise place.
    static func sameSpeakerRun(around index: Int, in messages: [MessageRecord]) -> ClosedRange<Int>? {
        guard messages.indices.contains(index) else { return nil }
        var lower = index
        while lower > 0, sameSpeaker(messages[lower - 1], messages[lower]) { lower -= 1 }
        var upper = index
        while upper + 1 < messages.count, sameSpeaker(messages[upper], messages[upper + 1]) { upper += 1 }
        return lower...upper
    }

    /// Les records à redessiner quand ceux de `touched` changent : chacun avec la suite de son auteur.
    /// Chaque suite n'est parcourue qu'une fois, même quand toute la fenêtre a bougé.
    static func redrawScope(touching touched: [Int], in messages: [MessageRecord]) -> [MessageRecord] {
        var covered = IndexSet()
        for index in touched where !covered.contains(index) {
            guard let run = sameSpeakerRun(around: index, in: messages) else { continue }
            covered.insert(integersIn: run)
        }
        return covered.map { messages[$0] }
    }

    private static func continues(_ earlier: MessageRecord, _ later: MessageRecord) -> Bool {
        !MessageDayGrouping.isGroupHead(
            previous: MessageRowGrouping.candidate(of: earlier),
            current: MessageRowGrouping.candidate(of: later)
        )
    }

    private static func sameSpeaker(_ earlier: MessageRecord, _ later: MessageRecord) -> Bool {
        !earlier.senderId.isEmpty
            && earlier.senderId == later.senderId
            && Calendar.current.isDate(earlier.createdAt, inSameDayAs: later.createdAt)
    }
}
