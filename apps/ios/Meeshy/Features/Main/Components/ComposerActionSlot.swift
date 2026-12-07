import Foundation

/// **Les lois de l'emplacement d'action du composer.**
///
/// L'emplacement de 44 points à droite du champ ne montre plus que le bouton
/// d'envoi (#22692) : les emojis rapides qui
/// l'occupaient au repos (#3927) vivent dans la bande unique. Les cadres à mots
/// de #5326 restent à un appui long du bouton d'envoi, sous la borne des sept
/// mots ci-dessous.
nonisolated enum ComposerActionSlot {
    /// **Au-delà de sept mots, la touche Retour passe à la ligne** (#6537): un texte long se met en forme, une phrase
    /// courte part d'une touche.
    static let textStickerWordLimit = 7

    /// Les mots d'une saisie — une loi PURE, insensible aux espaces multiples
    /// et aux retours à la ligne. `split(whereSeparator:)` écarte les
    /// séparations vides, donc « a   b\n\nc » vaut trois mots, pas six.
    static func wordCount(_ text: String) -> Int {
        text.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).count
    }

    /// `true` quand la saisie dépasse la borne — le seul prédicat que l'hôte
    /// consulte, pour que la borne ne se recopie nulle part.
    static func exceedsTextStickerLimit(_ text: String) -> Bool {
        wordCount(text) > textStickerWordLimit
    }
}
