import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **Le toucher du média passe APRÈS les gestes de la bulle** (#21175, correction du porteur) :
/// un balayage commencé sur l'image va à la bulle — le toucher échoue dès que le doigt bouge —, et une pression
/// tenue jusqu'au délai de l'appui long ouvre le menu du message sans rien ouvrir au relâché. Seul un toucher
/// franc ouvre le contenu.
nonisolated struct ContentLinkCardTapGate: Equatable {
    /// Le délai de l'appui long d'une pièce (`MessagePressClaim.pieceMinimumDuration`), le plus court du fil.
    static let holdDuration: TimeInterval = 0.3
    /// Une pression tenue dont le toucher n'est jamais arrivé ne doit pas avaler un toucher bien plus tard.
    static let staleAfter: TimeInterval = 30

    private(set) var heldAt: Date?

    mutating func held(at now: Date) {
        heldAt = now
    }

    /// Le toucher relâché ouvre-t-il le contenu ? La pression tenue est consommée dans tous les cas.
    mutating func tapOpens(at now: Date) -> Bool {
        defer { heldAt = nil }
        guard let heldAt else { return true }
        return now.timeIntervalSince(heldAt) > Self.staleAfter
    }
}

/// Le toucher franc du média, simultané : il ne retient ni le balayage ni l'appui long de la bulle.
struct ContentLinkCardOpenTap: ViewModifier {
    let onOpen: () -> Void
    @State private var gate = ContentLinkCardTapGate()

    func body(content: Content) -> some View {
        content
            .contentShape(Rectangle())
            .simultaneousGesture(
                LongPressGesture(minimumDuration: ContentLinkCardTapGate.holdDuration).onEnded { _ in
                    gate.held(at: Date())
                }
            )
            .onTapGesture {
                if gate.tapOpens(at: Date()) { onOpen() }
            }
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onOpen() }
    }
}

/// **La rangée d'action en pied de carte** (#21175) : le titre à gauche, puis « Copier le lien » et « Ouvrir », deux
/// cibles de 44 pt. Ouvrir ouvre la feuille de détail ; Copier écrit l'adresse publique du contenu. VoiceOver les
/// trouve en actions nommées de la carte (`ContentLinkCardLinkActions`).
struct ContentLinkCardActionRow: View {
    let title: String
    let isDark: Bool
    let onCopyLink: () -> Void
    let onOpen: () -> Void

    private var ink: Color { isDark ? MeeshyColors.indigo100 : MeeshyColors.indigo950 }

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                .foregroundStyle(ink)
                .lineLimit(1)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityHidden(true)
            button(icon: "doc.on.doc", label: ContentLinkCardActionCopy.copyLink, action: onCopyLink)
                .accessibilityIdentifier("content-link-card-copy-link")
            button(icon: "arrow.up.right", label: ContentLinkCardActionCopy.open, action: onOpen)
                .accessibilityIdentifier("content-link-card-open")
        }
        .padding(.leading, MeeshySpacing.md)
        .padding(.trailing, MeeshySpacing.xxs)
        .accessibilityHidden(true)
    }

    private func button(icon: String, label: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon)
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                .foregroundStyle(ink)
                .frame(width: 44, height: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// Au lecteur d'écran, la rangée se lit sur la carte : « Copier le lien » et « Ouvrir » en actions nommées.
struct ContentLinkCardLinkActions: ViewModifier {
    let onCopyLink: () -> Void
    let onOpen: () -> Void

    func body(content: Content) -> some View {
        content
            .accessibilityAction(named: Text(ContentLinkCardActionCopy.copyLink), onCopyLink)
            .accessibilityAction(named: Text(ContentLinkCardActionCopy.open), onOpen)
    }
}

enum ContentLinkCardActionCopy {
    static var copyLink: String {
        String(localized: "common.copyLink", defaultValue: "Copier le lien", bundle: .main)
    }

    static var open: String {
        String(localized: "feed.post.open", defaultValue: "Ouvrir", bundle: .main)
    }

    static var copied: String {
        String(localized: "feed.post.detail.copy_link.success", defaultValue: "Lien copié", bundle: .main)
    }
}

/// Ce que « Copier le lien » écrit : l'adresse que « Ouvrir » ouvrirait, et rien d'autre.
enum ContentLinkCardLinkCopier {
    static func copy(_ url: URL, to pasteboard: UIPasteboard = .general) {
        pasteboard.string = url.absoluteString
    }
}
