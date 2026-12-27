import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Écrire et joindre sur la fiche d'un membre (#21921)
//
// **Ce fichier n'écrit AUCUN composer** : il héberge `UniversalComposerBar`, la barre de toute l'app, à la même forme
// qu'ailleurs, sans repli. L'issue d'un envoi se dit dans la pilule du haut (#25932), jamais sous le champ. Ni vocal ni
// lieu (la fiche n'a ni la prise ni la feuille de consentement de la conversation), ni flamme ni effet (le chemin de
// partage ne les porte pas) : un contrôle qui ne ferait rien ne se pose pas (loi 4). Les pièces jointes ne s'offrent
// que vers notre directe ; une demande tient en 300 signes.
//
// La MÊME zone sert les deux faces de la fiche d'un autre : sous les icônes d'appel de la face Actions, et dans « Faire
// connaissance » sur la Vitrine d'un inconnu (#21940). Elle ne porte aucun espace autour d'elle : son hôte le donne.

struct ProfileQuickComposer: View {
    let request: ProfileLiveRequest

    @StateObject private var model: ProfileQuickComposerModel
    @Environment(\.meeshyProfileAccent) private var profileAccent

    init(request: ProfileLiveRequest, model: ProfileQuickComposerModel? = nil) {
        self.request = request
        let name = request.displayName
        _model = StateObject(wrappedValue: model ?? ProfileQuickComposerModel(userId: request.userId, onOutcome: { notice in
            let text = ProfileQuickComposerCopy.notice(notice, name: name)
            guard notice != .queued else { return FeedbackToastManager.shared.show(text, type: .info) }
            GestureOutcomePill.show(text, succeeded: !notice.isFailure)
        }))
    }

    private var accentHex: String { profileAccent ?? MeeshyColors.indigo400Hex }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            QuickComposerBar(model: model, accentHex: accentHex, placeholder: ProfileQuickComposerCopy.placeholder,
                             seed: .profileQuick, host: .profileQuick,
                             onSend: { text in Task { await model.send(text: text) } })
                .accessibilityIdentifier("profile.compose.bar")
            Text(ProfileQuickComposerCopy.route(model.route, name: request.displayName))
                .font(.footnote)
                .foregroundStyle(.secondary)
                .padding(.horizontal, MeeshySpacing.xs)
        }
        .task { await model.resolveRoute() }
        .accessibilityIdentifier("profile.compose")
    }
}

// MARK: - Les mots

extension ProfileQuickNotice {
    var isFailure: Bool {
        if case .failed = self { return true }
        return false
    }
}

enum ProfileQuickComposerCopy {
    static var placeholder: String {
        String(localized: "profile.compose.placeholder", defaultValue: "Écrire un message…", bundle: .main)
    }

    /// Où le message arrivera, dit avant d'écrire : la demande ne surprend personne.
    static func route(_ route: ProfileQuickRoute, name: String) -> String {
        switch route {
        case .request:
            String(localized: "profile.compose.route.request", defaultValue: "Arrivera dans les demandes de \(name)",
                   bundle: .main)
        case .direct, .unknown, .sealed:
            String(localized: "profile.compose.route.direct", defaultValue: "Arrivera dans votre conversation avec \(name)",
                   bundle: .main)
        }
    }

    static func notice(_ notice: ProfileQuickNotice, name: String) -> String {
        switch notice {
        case .sent:
            String(localized: "profile.compose.notice.sent", defaultValue: "Envoyé à \(name)", bundle: .main)
        case .requested:
            String(localized: "profile.compose.notice.requested",
                   defaultValue: "Demande envoyée : \(name) la verra dans ses demandes", bundle: .main)
        case .queued:
            String(localized: "profile.compose.notice.queued", defaultValue: "En cours d'envoi à \(name)", bundle: .main)
        case .failed(let reason):
            String(localized: "profile.compose.notice.failed", defaultValue: "Pas envoyé : \(reason)", bundle: .main)
        }
    }
}
