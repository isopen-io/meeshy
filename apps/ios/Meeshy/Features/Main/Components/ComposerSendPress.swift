import CoreGraphics
import Foundation
import MeeshySDK

/// **Le geste d'Envoyer** (#23151, #23152), une loi pure.
///
/// - un toucher envoie, taille inchangée ;
/// - un appui bref (`scaleDelay`) puis un glissé vertical franc passe en réglage de taille : vers le HAUT
///   agrandit, vers le BAS réduit, palier par palier, et lâcher envoie à ce palier — revenir au point de
///   départ rend la taille par défaut ;
/// - un appui long IMMOBILE ouvre les cadres à mots et n'envoie rien ; une fois le réglage commencé, il ne
///   l'ouvre plus ;
/// - glisser loin de côté annule, rien ne part.
nonisolated struct ComposerSendPress: Equatable {
    enum Phase: Equatable {
        case pressing
        case scaling(step: Int)
        case sheetOpened
        case cancelled
    }

    enum Outcome: Equatable {
        /// `step` nil : la taille déjà posée ne change pas.
        case send(step: Int?)
        case none
    }

    static let scaleDelay: TimeInterval = 0.18
    static let scaleThreshold: CGFloat = 10
    static let cancelDistance: CGFloat = 80

    /// L'hôte transmet les effets : sans lui, le glissé ne règle rien (un geste sans effet ne se pose pas).
    let scales: Bool
    private(set) var phase: Phase = .pressing

    init(scales: Bool) {
        self.scales = scales
    }

    mutating func move(elapsed: TimeInterval, translation: CGSize) {
        switch phase {
        case .sheetOpened, .cancelled:
            return
        case .pressing where abs(translation.width) > Self.cancelDistance,
             .scaling where abs(translation.width) > Self.cancelDistance:
            phase = .cancelled
        case .pressing:
            guard scales, elapsed >= Self.scaleDelay, abs(translation.height) >= Self.scaleThreshold else { return }
            phase = .scaling(step: MessageTextScale.step(forVerticalTranslation: translation.height))
        case .scaling:
            phase = .scaling(step: MessageTextScale.step(forVerticalTranslation: translation.height))
        }
    }

    /// `true` quand la feuille des cadres à mots doit s'ouvrir.
    mutating func longPressFired() -> Bool {
        guard phase == .pressing else { return false }
        phase = .sheetOpened
        return true
    }

    func end() -> Outcome {
        switch phase {
        case .pressing: .send(step: nil)
        case .scaling(let step): .send(step: step)
        case .sheetOpened, .cancelled: .none
        }
    }

    var scalingStep: Int? {
        if case .scaling(let step) = phase { return step }
        return nil
    }
}
