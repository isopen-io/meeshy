import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Le lien posé sur la scène (#25072)

extension StickerPickerView {

    /// L'adresse tapée ou collée, si elle n'ouvre que le web.
    var typedLinkURL: URL? { SceneLink.typed(typedLink) }

    /// Les emplacements des vignettes de la famille lien.
    var linkSlots: [String: String] { StickerLinkField.slots(for: typedLinkURL, title: linkTitle) }

    /// **Un champ, un bouton COLLER, la grille dessous.** Le cas nominal tient
    /// en trois gestes : ouvrir, coller, taper un style.
    @ViewBuilder
    var linkTab: some View {
        VStack(alignment: .leading, spacing: 8) {
            StickerLinkField(typed: $typedLink, title: $linkTitle, preview: sceneLinkPreview)
            templateGrid(family: .link, enabled: typedLinkURL != nil)
        }
        .padding(.top, 6)
    }
}

/// Le champ d'adresse de l'onglet Lien : la saisie, le collage, le refus d'une
/// adresse qui n'ouvre pas le web (`javascript:`, `file:`) et le titre de la
/// page, lu par l'aperçu que l'app injecte.
struct StickerLinkField: View {
    @Binding var typed: String
    @Binding var title: String?
    let preview: StickerSceneLinkPreview?

    private var url: URL? { SceneLink.typed(typed) }

    /// L'adresse saisie, sinon un spécimen qui montre le style sans rien
    /// poser — la grammaire de l'onglet Texte.
    static func slots(for url: URL?, title: String?) -> [String: String] {
        guard let url else {
            return [SceneLink.hostSlot: String(localized: "sticker.link.specimen.host",
                                               defaultValue: "votre-lien.com", bundle: .module),
                    SceneLink.titleSlot: String(localized: "sticker.link.specimen.title",
                                                defaultValue: "Le titre de la page", bundle: .module)]
        }
        return SceneLink.slots(url: url, title: title)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                linkField
                linkPasteButton
            }
            if !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, url == nil {
                Text(String(localized: "sticker.link.refused",
                            defaultValue: "Seules les adresses web (https) se posent sur la scène",
                            bundle: .module))
                    .font(MeeshyFont.relative(12))
                    .foregroundStyle(.secondary)
            }
        }
        .task(id: url?.absoluteString) { await refreshTitle() }
    }

    private var linkField: some View {
        TextField(String(localized: "sticker.link.placeholder",
                         defaultValue: "Collez ou tapez une adresse…", bundle: .module),
                  text: $typed)
            .font(MeeshyFont.relative(15, weight: .medium, design: .rounded))
            .textFieldStyle(.plain)
            .keyboardType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .padding(.horizontal, 14)
            .frame(minHeight: 44)
            .background(Capsule().fill(Color.primary.opacity(0.06)))
            .overlay(Capsule().stroke(Color.primary.opacity(0.10), lineWidth: 1))
            .accessibilityLabel(String(localized: "sticker.link.field.a11y",
                                       defaultValue: "Adresse du lien", bundle: .module))
    }

    private var linkPasteButton: some View {
        Button {
            if let copied = UIPasteboard.general.string { typed = copied }
        } label: {
            Image(systemName: "doc.on.clipboard")
                .font(MeeshyFont.relative(15, weight: .semibold))
                .frame(width: 44, height: 44)
                .background(Circle().fill(Color.primary.opacity(0.06)))
                .contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(String(localized: "sticker.link.paste",
                                   defaultValue: "Coller l'adresse", bundle: .module))
    }

    /// Une adresse qui change efface l'ancien titre : la carte ne nomme
    /// jamais une autre page.
    @MainActor
    private func refreshTitle() async {
        title = nil
        guard let url, let preview else { return }
        let lu = await preview.title(for: url)
        guard !Task.isCancelled, self.url == url else { return }
        title = lu
    }
}
