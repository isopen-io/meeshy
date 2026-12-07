import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce qu'un hôte remet à la barre pour offrir les mentions** (#22484, loi 10
/// de `docs/product/barre-de-saisie-vue-finale.md`). Un hôte qui ne la remet
/// pas n'a ni (@) ni chips (loi 8).
struct ComposerMentionSource {
    let controller: MentionComposerController
    let accentColor: String
    let pick: (MentionCandidate) -> Void

    /// La conversation : le candidat choisi s'insère dans SON texte, comme le
    /// faisait le panneau posé au-dessus de la barre.
    @MainActor static func conversation(_ viewModel: ConversationViewModel, text: ConversationComposerTextModel,
                                        accent: String) -> ComposerMentionSource {
        .init(controller: viewModel.mentionController, accentColor: accent) { candidate in
            text.text = viewModel.insertMention(candidate, into: text.text)
        }
    }
}

/// La bande au-dessus du champ quand l'hôte offre les mentions : elle observe
/// le contrôleur, et les chips y prennent la place des emojis et du détail.
struct ComposerMentionAwareFieldBand<Band: View>: View {
    @ObservedObject var controller: MentionComposerController
    let accentColor: String
    let reduceMotion: Bool
    let pick: (MentionCandidate) -> Void
    let band: (_ mentionsOpen: Bool) -> Band

    var body: some View {
        let open = controller.activeQuery != nil
        VStack(spacing: 0) {
            if open {
                ComposerMentionChips(controller: controller, accentColor: accentColor, pick: pick)
                    .transition(reduceMotion ? .identity : .opacity.combined(with: .move(edge: .bottom)))
            }
            band(open)
        }
        .animation(reduceMotion ? nil : MeeshyMotion.animation(.rise, reduce: false), value: open)
    }
}

/// **Le (@) du champ** (#22484) : il ouvre la même liste que taper « @ ».
/// Bouton de verre du kit (32 pt, cible de 44 pt) ; VoiceOver : « Mentionner ».
struct ComposerMentionDoor: View {
    let tint: Color
    let action: () -> Void

    var body: some View {
        MeeshyGlassButton(systemImage: "at",
                          label: String(localized: "composer.mention.door", defaultValue: "Mentionner", bundle: .main),
                          size: .s32, glyphTint: tint, action: action)
            .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
    }
}

/// **Les personnes à mentionner, en chips à défilement horizontal** : avatar
/// avec sa décoration et son cercle, point de présence (rien si le serveur ne
/// la sert pas), nom. Ce qu'on tape après « @ » filtre la rangée (le
/// contrôleur le fait déjà).
struct ComposerMentionChips: View {
    @ObservedObject var controller: MentionComposerController
    let accentColor: String
    let pick: (MentionCandidate) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                if controller.suggestions.isEmpty {
                    Text(controller.isResolving
                         ? String(localized: "composer.mention.loading", defaultValue: "Chargement des mentions", bundle: .main)
                         : ComposerDocumentCopy.mentionEmpty)
                        .font(.footnote.weight(.medium))
                        .foregroundStyle(.secondary)
                        .frame(minHeight: MeeshyControlSize.tapTarget)
                }
                ForEach(controller.suggestions) { candidate in
                    chip(candidate)
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
        }
        .frame(height: MeeshyControlSize.tapTarget + MeeshySpacing.xs)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "composer.mention.row", defaultValue: "Personnes à mentionner", bundle: .main))
    }

    private func chip(_ candidate: MentionCandidate) -> some View {
        Button { pick(candidate) } label: {
            HStack(spacing: MeeshySpacing.xs) {
                LivePresence { MeeshyAvatar(
                    name: candidate.displayName,
                    context: .custom(28),
                    accentColor: accentColor,
                    avatarURL: candidate.avatarURL,
                    presenceState: PresenceManager.shared.presenceState(for: candidate.id),
                    ring: candidate.ring
                ) }
                Text(candidate.displayName)
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
            }
            .padding(.leading, MeeshySpacing.xxs)
            .padding(.trailing, MeeshySpacing.smPlus)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .meeshyGlass(in: Capsule(), isInteractive: true)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(String(localized: "composer.mention.label", defaultValue: "Mention", bundle: .main)) \(candidate.displayName)")
    }
}
