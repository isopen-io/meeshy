import Foundation
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que la carte sert à l'instant, hors du geste : le repos, la fiche d'une personne, ma fiche, une zone ouverte, une
/// recherche de lieu.
nonisolated enum UnifiedMapSituation: Equatable, Sendable, CaseIterable {
    case rest
    case personCard
    case selfCard
    case zone
    case search

    /// La fiche d'une personne l'emporte sur une zone, la zone sur ma fiche : le plus récent des gestes tient le bas.
    static func resolve(showsCards: Bool, showsSelfCard: Bool, zoneIsOpen: Bool, isSearching: Bool = false) -> UnifiedMapSituation {
        if isSearching { return .search }
        if showsCards { return .personCard }
        if zoneIsOpen { return .zone }
        return showsSelfCard ? .selfCard : .rest
    }
}

/// Une pièce du chrome posé sur la carte.
nonisolated enum UnifiedMapChromePart: Equatable, Sendable, CaseIterable {
    case placeTitle
    case closeButton
    case notices
    case viewersCapsule
    case kindChips
    case rail
    case modeButton
    case styleButton
    case locateButton
    case staffButton
    case selfHandle
}

/// Ce qu'une pièce devient : montrée, estompée (elle garde sa place, ne prend plus le doigt et se tait), ou absente.
nonisolated enum UnifiedMapChromePresence: Equatable, Sendable {
    case shown
    case faded
    case absent

    var opacity: Double { self == .shown ? 1 : 0 }
    var takesTouches: Bool { self == .shown }
    var isMounted: Bool { self != .absent }
}

/// QUEL CHROME SE MONTRE (#24074) : à chaque instant, seulement ce qui sert.
///
/// - Le titre de lieu, la sortie et les bannières d'état sont toujours là.
/// - Pendant que la carte bouge, tout le reste s'estompe SANS quitter sa place : rien ne saute, rien ne se remet en
///   page ; à l'arrêt il revient.
/// - Une fiche retire ce qu'elle rend inutile : la fiche d'une personne retire les puces de type et le mode d'affichage
///   des publications, et garde le rail, d'où l'on touche une autre personne ou soi (#24115) ; ma fiche retire « qui me
///   voit », qu'elle dit déjà, et sa poignée ; une zone retire le rail et le mode d'affichage.
nonisolated enum UnifiedMapChrome {
    static let fadeOut: TimeInterval = 0.12
    static let fadeIn: TimeInterval = 0.22
    /// Le fondu d'un titre de lieu qui change.
    static let titleFade: TimeInterval = 0.2

    static let alwaysShown: Set<UnifiedMapChromePart> = [.placeTitle, .closeButton, .notices]

    static func absent(in situation: UnifiedMapSituation) -> Set<UnifiedMapChromePart> {
        switch situation {
        case .rest: return []
        case .personCard: return [.kindChips, .modeButton, .selfHandle]
        case .selfCard: return [.viewersCapsule, .selfHandle]
        case .zone: return [.rail, .modeButton, .selfHandle]
        case .search: return Set(UnifiedMapChromePart.allCases).subtracting(alwaysShown)
        }
    }

    static func presence(of part: UnifiedMapChromePart, in situation: UnifiedMapSituation,
                         isMoving: Bool) -> UnifiedMapChromePresence {
        if alwaysShown.contains(part) { return .shown }
        if absent(in: situation).contains(part) { return .absent }
        return isMoving ? .faded : .shown
    }

    static func fade(to presence: UnifiedMapChromePresence) -> TimeInterval {
        presence == .shown ? fadeIn : fadeOut
    }
}

/// LA DENSITÉ DE LA CARTE (#24074) : le DESSIN rapetisse, la cible reste à 44 pt.
nonisolated enum UnifiedMapSizing {
    /// Les boutons ronds du chrome : 36 pt dessinés (44 avant), glyphe de 18.
    static let chromeButton: MeeshyGlassButtonSize = .s36
    /// Les actions d'une fiche : l'action libellée du kit à sa taille DENSE (K32, #26589) — disque de 36 pt, mot en
    /// 11 pt dessous, cible de 44 × 56 (88 avant).
    static let action: MeeshyLabeledActionSize = .s36
    /// L'avatar d'une fiche : 40 pt (48 avant).
    static let cardAvatar: CGFloat = 40
    /// Une rangée de personne (les personnes d'une zone) : la rangée compacte du kit, 52 pt de haut (64 avant) autour
    /// d'un avatar de 36 (44 avant). Qui me voit est passé derrière le ⋯ de ma fiche (#24113).
    static let personRow: MeeshyPersonRowSize = .compact
    static let zoneAvatar: CGFloat = 36
    /// L'espace entre les blocs d'une fiche : 8 pt (12 avant) ; sa marge : 12 pt (16 avant).
    static let cardSpacing: CGFloat = MeeshySpacing.sm
    static let cardPadding: CGFloat = MeeshySpacing.md
    /// Le haut et le bas d'une fiche de la rangée : moins que les côtés, la fiche tient en deux rangées (#24114).
    static let cardVerticalPadding: CGFloat = MeeshySpacing.sm
    /// La cible, inchangée.
    static let target: CGFloat = MeeshyControlSize.tapTarget
}

/// LE VERRE DE LA CARTE (#24947) : sur le plan et le relief, il laisse voir la carte sans la givrer ni la foncer ; sur
/// l'imagerie satellite, il garde le givre du système, sans lequel l'encre du thème ne se lit pas.
nonisolated enum UnifiedMapGlass {
    static func isClear(over style: UnifiedMapStyle) -> Bool {
        style != .satellite
    }
}

/// LE ⋯ D'UNE FICHE (#26589) : le disque de verre du kit (K02) à la taille du chrome, libellé d'un `Menu` qui
/// s'habille comme un bouton ; la cible reste de 44 pt. L'hôte pose le nom VoiceOver sur le `Menu`.
struct UnifiedMapMoreFace: View {
    var body: some View {
        MeeshyGlassButtonFace(systemImage: "ellipsis", size: UnifiedMapSizing.chromeButton, tone: .theme,
                              glyphTint: ThemeManager.shared.textSecondary)
            .frame(width: UnifiedMapSizing.target, height: UnifiedMapSizing.target)
            .contentShape(Rectangle())
    }
}
