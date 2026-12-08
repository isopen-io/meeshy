import Foundation

/// **Ce qu'affiche une moitié de sticker réunie à sa complémentaire (#22858).**
///
/// La loi d'appariement (`StickerPairingLaw`) dit quel message porte la fusion ;
/// ce type dit ce que sa bulle dessine : le sticker entier de la combinaison,
/// les deux moitiés tant que son film n'est pas sur l'appareil, et les deux
/// auteurs.
///
/// Rien de ceci ne voyage ni ne se garde : la fusion se DÉDUIT de la
/// conversation à chaque affichage, et se pose sur le message au moment de
/// dessiner sa ligne, comme l'état de visite.
public struct StickerFusion: Equatable, Hashable, Sendable {

    /// La combinaison que les deux moitiés composent : ses deux moitiés et le
    /// sticker entier.
    public let combination: StickerCombination
    /// Qui tient la moitié `a`, et qui tient la moitié `b`.
    public let authorAId: String
    public let authorBId: String
    /// Les deux auteurs, nommés par l'hôte POUR ce lecteur (« Vous » pour
    /// lui-même) : la fusion se signe à deux.
    public let authorAName: String?
    public let authorBName: String?

    public init(
        combination: StickerCombination,
        authorAId: String,
        authorBId: String,
        authorAName: String? = nil,
        authorBName: String? = nil
    ) {
        self.combination = combination
        self.authorAId = authorAId
        self.authorBId = authorBId
        self.authorAName = authorAName
        self.authorBName = authorBName
    }

    /// Le sticker entier de la combinaison.
    public var templateId: String { combination.fusion }
}
