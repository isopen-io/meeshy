import SwiftUI
import MeeshyUI

/// Les sections d'explication de la fiche Chiffrement (#12880) : une section
/// par sujet, un fait par ligne, son symbole décoratif caché à VoiceOver.
struct ConversationEncryptionExplanationSections: View {
    let explanation: ConversationEncryptionExplanation
    /// Les sujets qu'un hôte rend lui-même, dans sa propre section (la bascule, épure #18078).
    var omitting: Set<ConversationEncryptionExplanation.Topic> = []
    @Binding var openNoteID: String?

    var body: some View {
        ForEach(explanation.sections.filter { !omitting.contains($0.topic) }, id: \.topic) { section in
            Section {
                ForEach(section.facts, id: \.self) { fact in
                    ConversationEncryptionFactRow(fact: fact, openNoteID: $openNoteID)
                }
            } header: {
                Text(section.topic.title)
            }
        }
    }
}

/// Un fait de la fiche : son symbole décoratif, sa phrase, et son (i) quand il en porte un.
struct ConversationEncryptionFactRow: View {
    let fact: ConversationEncryptionExplanation.Fact
    @Binding var openNoteID: String?

    var body: some View {
        Label {
            MeeshyInfoNoted(note: fact.note, openNoteID: $openNoteID) {
                Text(fact.text)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } icon: {
            Image(systemName: fact.systemImage)
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
        }
    }
}

/// Au moment d'activer (#10789) : ce que le mode choisi retire aux pièces
/// jointes, dit avant le geste qui ne se défait pas. Rien pour un mode que le
/// serveur lit.
struct ConversationEncryptionActivationTradeOffs: View {
    let mode: ConversationEncryptionModeChoice

    var body: some View {
        let facts = ConversationEncryptionExplanation.activationTradeOffs(for: mode)
        if !facts.isEmpty {
            Section {
                ForEach(facts, id: \.self) { fact in
                    ConversationEncryptionFactRow(fact: fact, openNoteID: .constant(nil))
                }
            } header: {
                Text(String(localized: "conversation.encryption.detail.activationTradeOffsHeader",
                            defaultValue: "Ce que le bout en bout retire aux pièces jointes", bundle: .main))
            }
        }
    }
}
