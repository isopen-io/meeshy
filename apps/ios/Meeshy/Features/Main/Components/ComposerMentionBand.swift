import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Ce qu'un hôte remet à la barre pour offrir les mentions** (#22484, loi 10
/// de `docs/product/barre-de-saisie-vue-finale.md`). Un hôte qui ne la remet
/// pas n'a ni (@) ni chips (loi 8).
struct ComposerMentionSource {
    let controller: MentionComposerController
    let pick: (MentionCandidate) -> Void

    /// La conversation : le candidat choisi s'insère dans SON texte, comme le
    /// faisait le panneau posé au-dessus de la barre.
    @MainActor static func conversation(_ viewModel: ConversationViewModel,
                                        text: ConversationComposerTextModel) -> ComposerMentionSource {
        .init(controller: viewModel.mentionController) { candidate in
            text.text = viewModel.insertMention(candidate, into: text.text)
        }
    }

    /// Les autres hôtes (commentaires, détail d'un post, réponse à un média,
    /// story, #22693) : le candidat remplace le « @fragment » de leur texte.
    @MainActor static func writing(into text: Binding<String>,
                                   controller: MentionComposerController) -> ComposerMentionSource {
        .init(controller: controller) { candidate in
            text.wrappedValue = controller.insertMention(candidate, into: text.wrappedValue)
        }
    }
}

/// La bande unique quand l'hôte offre les mentions : elle observe le
/// contrôleur et dit à la bande si une mention est ouverte, et qui est membre.
struct ComposerMentionAwareFieldBand<Band: View>: View {
    @ObservedObject var controller: MentionComposerController
    let band: (_ mentionsOpen: Bool, _ memberIds: Set<String>) -> Band

    var body: some View {
        band(controller.activeQuery != nil, controller.memberIds)
    }
}

/// **Ce qu'écrit un toucher du (@)** (#22692, reprise du lot
/// interrompu de la barre) : un « @ » qui ouvre la liste par la même règle
/// que la frappe (`ComposerMentionQuery`), jamais un second si une mention est
/// en cours, et une espace avant si le mot précédent le touche.
nonisolated enum ComposerMentionTrigger {
    static func opening(_ text: String) -> String {
        guard ComposerMentionQuery.trailingHandle(in: text) == nil else { return text }
        guard let last = text.last, !last.isWhitespace else { return text + "@" }
        return text + " @"
    }
}

/// **Les membres de la conversation d'abord, puis les contacts** (loi 14) :
/// le partage garde l'ordre que la règle des suggestions a fixé dans chaque
/// groupe.
nonisolated struct ComposerMentionSections: Equatable {
    let members: [MentionCandidate]
    let contacts: [MentionCandidate]

    init(_ suggestions: [MentionCandidate], memberIds: Set<String>) {
        members = suggestions.filter { memberIds.contains($0.id) }
        contacts = suggestions.filter { !memberIds.contains($0.id) }
    }
}

/// **Le (@) du champ** (#22484) : il ouvre la même liste que taper « @ ».
/// Bouton de verre du kit (32 pt, cible de 44 pt) ; VoiceOver : « Mentionner ».
/// Écran 3 de la planche : un disque clair (ton du thème, comme les chips)
/// lavé de l'accent, glyphe à l'accent.
struct ComposerMentionDoor: View {
    let accent: Color
    let action: () -> Void

    var glass: MeeshyGlassButton<MeeshyGlassButtonSymbol, MeeshyGlassButtonNoBadge> {
        MeeshyGlassButton(systemImage: "at",
                          label: String(localized: "composer.mention.door", defaultValue: "Mentionner", bundle: .main),
                          size: .s32, tone: .theme, tint: accent.opacity(MeeshyOpacity.light), glyphTint: accent, action: action)
    }

    var body: some View {
        glass.frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
    }
}

/// **Les personnes à mentionner, en chips à défilement horizontal** (loi 10,
/// #22692) : « MEMBRES » puis « CONTACTS » ; chaque chip
/// porte l'avatar central (décoration et cercle servis, point de présence
/// seulement si le serveur la sert), le nom, une cible de 44 pt et de l'air.
/// Ce qu'on tape après « @ » filtre la rangée (le contrôleur le fait déjà).
/// Chaque chip est un verre teinté de la couleur de la PERSONNE — jamais de
/// celle de la conversation (retour porteur, #22693).
struct ComposerMentionChips: View {
    @ObservedObject var controller: MentionComposerController
    let memberIds: Set<String>
    let pick: (MentionCandidate) -> Void

    static let avatarSize: CGFloat = 34

    /// La couleur qui représente la personne ailleurs dans l'app — son avatar,
    /// son nom dans le fil (`senderColor`) : celle de son nom affiché.
    static func tint(for candidate: MentionCandidate) -> String {
        DynamicColorGenerator.colorForName(candidate.displayName)
    }

    var body: some View {
        let sections = ComposerMentionSections(controller.suggestions, memberIds: memberIds)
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
                section(String(localized: "composer.mention.section.members", defaultValue: "Membres", bundle: .main),
                        sections.members)
                section(String(localized: "composer.mention.section.contacts", defaultValue: "Contacts", bundle: .main),
                        sections.contacts)
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xs)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "composer.mention.row", defaultValue: "Personnes à mentionner", bundle: .main))
    }

    @ViewBuilder
    private func section(_ title: String, _ people: [MentionCandidate]) -> some View {
        if !people.isEmpty {
            Text(title.uppercased())
                .font(.caption2.weight(.bold))
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.isHeader)
            ForEach(people) { chip($0) }
        }
    }

    private func chip(_ candidate: MentionCandidate) -> some View {
        let tint = Self.tint(for: candidate)
        return Button { pick(candidate) } label: {
            HStack(spacing: MeeshySpacing.sm) {
                LivePresence { MeeshyAvatar(
                    name: candidate.displayName,
                    context: .custom(Self.avatarSize),
                    accentColor: tint,
                    avatarURL: candidate.avatarURL,
                    presenceState: PresenceManager.shared.presenceState(for: candidate.id),
                    ring: candidate.ring
                ) }
                Text(candidate.displayName)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.primary)
                    .lineLimit(1)
            }
            .padding(.leading, MeeshySpacing.xs)
            .padding(.trailing, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xxs)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .meeshyGlass(in: Capsule(), tone: .theme, tint: Color(hex: tint).opacity(0.2), isInteractive: true)
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .accessibilityLabel("\(String(localized: "composer.mention.label", defaultValue: "Mention", bundle: .main)) \(candidate.displayName)")
    }
}
