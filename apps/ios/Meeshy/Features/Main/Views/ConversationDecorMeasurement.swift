//
//  ConversationDecorMeasurement.swift
//  Meeshy
//
//  Mesure du fond de conversation : signposts, sonde d'évaluation du décor,
//  repère du premier rendu (#22107). Découpé de ConversationAnimatedBackground (#23082).
//

import SwiftUI
import MeeshySDK
import MeeshyUI
import os

// MARK: - Mesure (#22107)

/// Ce que le fond coûte à l'ouverture du fil, lisible dans Instruments (Points of Interest) :
/// un événement par évaluation du décor, un intervalle de la création de l'écran à son apparition.
nonisolated enum ConversationBackgroundSignposts {
    static let signposter = OSSignposter(subsystem: "me.meeshy.app", category: .pointsOfInterest)
    static let body: StaticString = "ConversationBackground.body"
    static let firstRender: StaticString = "Conversation.firstRender"
}

/// Qui entend chaque évaluation du décor : le signpost en production, un compteur sous test.
/// Une CLASSE : l'environnement la compare par identité, une fermeture nue y paraîtrait neuve
/// à chaque rendu et réévaluerait le décor qu'elle observe.
final class ConversationDecorEvaluationProbe {
    let record: () -> Void

    init(record: @escaping () -> Void) {
        self.record = record
    }

    nonisolated deinit {}

    static let signpost = ConversationDecorEvaluationProbe {
        ConversationBackgroundSignposts.signposter.emitEvent(ConversationBackgroundSignposts.body)
        Logger.ui.debug("perf:ios.background.decor")
    }
}

private struct ConversationDecorEvaluationProbeKey: EnvironmentKey {
    static let defaultValue = ConversationDecorEvaluationProbe.signpost
}

extension EnvironmentValues {
    var conversationDecorProbe: ConversationDecorEvaluationProbe {
        get { self[ConversationDecorEvaluationProbeKey.self] }
        set { self[ConversationDecorEvaluationProbeKey.self] = newValue }
    }
}

/// L'intervalle `Conversation.firstRender` : ouvert à la première évaluation du fond, fermé à son
/// apparition, une seule fois par écran.
@MainActor
final class ConversationFirstRenderMark {
    private var interval: OSSignpostIntervalState?
    private var startedAt: CFTimeInterval = 0
    private var settled = false

    nonisolated deinit {}

    func begin() {
        guard interval == nil, !settled else { return }
        startedAt = CACurrentMediaTime()
        interval = ConversationBackgroundSignposts.signposter.beginInterval(ConversationBackgroundSignposts.firstRender)
    }

    func end() {
        guard let interval else { return }
        ConversationBackgroundSignposts.signposter.endInterval(ConversationBackgroundSignposts.firstRender, interval)
        let ms = Int(((CACurrentMediaTime() - startedAt) * 1000).rounded())
        Logger.ui.info("perf:ios.conversation.firstRender durationMs=\(ms, privacy: .public)")
        self.interval = nil
        settled = true
    }
}
