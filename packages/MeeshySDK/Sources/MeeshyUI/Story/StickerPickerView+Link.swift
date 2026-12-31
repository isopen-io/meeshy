import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Le lien posé sur la scène (#25072)

extension StickerPickerView {

    /// L'adresse tapée ou collée, si elle n'ouvre que le web.
    var typedLinkURL: URL? { SceneLink.typed(typedLink) }

    /// Les emplacements des vignettes de la famille lien.
    var linkSlots: [String: String] { StickerLinkField.slots(for: typedLinkURL, facts: linkFacts) }

    /// Le lien écrit dans l'onglet Texte (#26804), là où l'hôte pose des liens.
    var typedTextLink: SceneTypedLink? {
        sceneLinkPreview == nil ? nil : SceneLink.recognized(in: typedStickerTextTrimmed)
    }

    /// **Un champ, un bouton COLLER, la grille dessous.** Le cas nominal tient
    /// en trois gestes : ouvrir, coller, taper un style.
    @ViewBuilder
    var linkTab: some View {
        VStack(alignment: .leading, spacing: 8) {
            StickerLinkField(typed: $typedLink)
                .modifier(StickerLinkFactsReader(url: typedLinkURL, preview: sceneLinkPreview, facts: $linkFacts))
            templateGrid(family: .link, enabled: typedLinkURL != nil)
        }
        .padding(.top, 6)
    }

    /// Le texte tapé est une adresse : ses formes de lien prennent la place des
    /// cadres de texte, qui n'en feraient rien de cliquable.
    func typedLinkGrid(_ link: SceneTypedLink) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(String(localized: "sticker.text.isLink", defaultValue: "C'est un lien : choisissez sa forme",
                        bundle: .module))
                .font(MeeshyFont.relative(12))
                .foregroundStyle(.secondary)
            templateGrid(family: .link, slots: SceneLink.posedSlots(url: link.url, facts: linkFacts))
        }
        .modifier(StickerLinkFactsReader(url: link.url, preview: sceneLinkPreview, facts: $linkFacts))
    }
}

/// Lit ce qu'une adresse annonce, à chaque adresse nouvelle. Une adresse qui
/// change efface d'abord l'ancienne réponse : la carte ne nomme jamais une
/// autre page.
struct StickerLinkFactsReader: ViewModifier {
    let url: URL?
    let preview: StickerSceneLinkPreview?
    @Binding var facts: SceneLinkFacts

    func body(content: Content) -> some View {
        content.task(id: url) {
            facts = .none
            guard let url, let preview, await cancellableSleep(for: .milliseconds(300)) else { return }
            let read = await preview.facts(about: url)
            guard !Task.isCancelled else { return }
            facts = read
        }
    }
}

/// Le champ d'adresse de l'onglet Lien : la saisie, le collage, le refus d'une
/// adresse qui n'ouvre pas le web (`javascript:`, `file:`).
struct StickerLinkField: View {
    @Binding var typed: String

    private var url: URL? { SceneLink.typed(typed) }

    /// L'adresse saisie, sinon un spécimen qui montre le style sans rien
    /// poser — la grammaire de l'onglet Texte.
    static func slots(for url: URL?, facts: SceneLinkFacts) -> [String: String] {
        guard let url else {
            return [SceneLink.hostSlot: String(localized: "sticker.link.specimen.host",
                                               defaultValue: "votre-lien.com", bundle: .module),
                    SceneLink.titleSlot: String(localized: "sticker.link.specimen.title",
                                                defaultValue: "Le titre de la page", bundle: .module)]
        }
        return SceneLink.posedSlots(url: url, facts: facts)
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

    /// `PasteButton` du système, jamais un bouton qui lirait le presse-papier :
    /// l'accès est accordé sans la bannière « Coller depuis … », le bouton se
    /// désactive quand il n'y a rien à coller, et son libellé est déjà traduit.
    private var linkPasteButton: some View {
        PasteButton(payloadType: String.self) { copied in
            guard let first = copied.first else { return }
            Task { @MainActor in typed = first }
        }
        .labelStyle(.iconOnly)
        .buttonBorderShape(.capsule)
        .frame(minHeight: 44)
    }
}
