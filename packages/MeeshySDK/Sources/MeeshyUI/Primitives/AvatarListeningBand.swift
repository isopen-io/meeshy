import SwiftUI

// MARK: - Ce qu'une personne écoute, tel que servi (#16755, iso web #16729)
//
// Ce qu'une personne écoute ou regarde, au détail que son cercle ouvre : la CATÉGORIE pour un Proche, le TITRE et
// l'ORIGINE pour un Sang. Ce détail ne se décide pas ici : l'app remet le texte que la passerelle a servi, déjà tronqué
// pour ce lecteur. Il tourne en orbite autour de l'avatar (`AvatarListeningOrbit`, #19854) ; le bandeau qui le posait
// en bas du cercle est parti avec sa formule (#22622).

/// Ce que l'app remet à l'orbite : le glyphe de la catégorie (décoratif), le texte qui défile, et la phrase que
/// VoiceOver entend.
public nonisolated struct AvatarListening: Equatable, Sendable {
    public let glyph: String
    public let text: String
    public let spoken: String

    public init(glyph: String, text: String, spoken: String) {
        self.glyph = glyph
        self.text = text
        self.spoken = spoken
    }
}
