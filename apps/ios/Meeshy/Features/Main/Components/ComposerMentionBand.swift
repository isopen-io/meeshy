import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **Ce qu'un hôte remet à la barre pour offrir les mentions** (#22484, loi 10
/// de `docs/product/barre-de-saisie-vue-finale.md`). Un hôte qui ne la remet
/// pas n'a ni (@) ni chips (loi 8).
struct ComposerMentionSource {
    let controller: MentionComposerController
    let pick: (MentionCandidate) -> Void
    /// Les membres les plus actifs, pour l'appui long sur (@) (F5) ; `nil` ⇒ pas de menu.
    var mostActive: (() -> [MentionCandidate])? = nil

    /// La conversation : le candidat choisi s'insère dans SON texte, comme le
    /// faisait le panneau posé au-dessus de la barre.
    @MainActor static func conversation(_ viewModel: ConversationViewModel,
                                        text: ConversationComposerTextModel) -> ComposerMentionSource {
        let offered = ComposerMostActiveMention.offered(conversationType: viewModel.mentionController.target?.conversationType)
        return .init(controller: viewModel.mentionController, pick: { candidate in
            text.text = viewModel.insertMention(candidate, into: text.text)
        }, mostActive: offered ? { [weak viewModel] in
            ComposerMostActiveMention.ranked(senders: ConversationMessageProjector.senders(of: viewModel?.messages ?? []))
        } : nil)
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

/// **Les membres d'abord, puis les autres, d'un seul tenant** (F3, #24357) :
/// la rangée garde l'ordre que la règle des suggestions a fixé dans chaque
/// groupe, et ne porte aucun libellé (« Membres », « Contacts ») — la place
/// d'une personne dans la rangée suffit à dire d'où elle vient.
nonisolated enum ComposerMentionOrder {
    static func ordered(_ suggestions: [MentionCandidate], memberIds: Set<String>) -> [MentionCandidate] {
        suggestions.filter { memberIds.contains($0.id) } + suggestions.filter { !memberIds.contains($0.id) }
    }
}

/// **Où le (@) s'offre** (#22693, loi 8) : sur chaque hôte qui sert les
/// mentions, jamais ailleurs. L'aperçu d'une conversation (notification,
/// aperçu tiré) n'en sert pas ; l'invité d'un lien, si — la passerelle lui
/// sert les auteurs du fil comme membres connus (#10205).
nonisolated enum ComposerMentionHost: Equatable {
    case conversation(isPreview: Bool, isGuest: Bool)
    case comments
    case postDetail
    case mediaReply
    case storyReply

    var offersMentions: Bool {
        switch self {
        case .conversation(let isPreview, _): return !isPreview
        case .comments, .postDetail, .mediaReply, .storyReply: return true
        }
    }

    @MainActor func source(_ make: () -> ComposerMentionSource) -> ComposerMentionSource? {
        offersMentions ? make() : nil
    }
}

/// **L'encre du (@), lisible sur son disque** (#22693, WCAG 1.4.11) : le
/// disque est PLEIN (fond de la feuille lavé de l'accent), donc son contraste
/// ne dépend pas de ce qu'il couvre ; le glyphe prend l'accent, assombri en
/// clair (éclairci en sombre) jusqu'à `minimumContrast` sur ce disque. La
/// marge au-dessus de 3:1 couvre le rendu de la plaque autour.
nonisolated struct ComposerMentionDoorInk: Equatable {
    static let minimumContrast = 4.5

    let backdrop: MeeshyKitRGB
    let ink: MeeshyKitRGB

    init(accent: MeeshyKitRGB, isDark: Bool) {
        let ground = Self.rgb(MeeshyColors.backgroundSecondary(isDark: isDark))
        let backdrop = ground.mixed(with: accent, share: MeeshyOpacity.light)
        self.backdrop = backdrop
        self.ink = isDark ? Self.lightened(accent, toContrast: Self.minimumContrast, on: backdrop)
                          : accent.darkened(toContrast: Self.minimumContrast, on: backdrop)
    }

    var contrast: Double { MeeshyKitRGB.contrast(ink, backdrop) }

    var inkColor: Color { Self.color(ink) }
    var backdropColor: Color { Self.color(backdrop) }

    static func rgb(_ color: Color) -> MeeshyKitRGB {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
        UIColor(color).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
        return MeeshyKitRGB(red: Double(red), green: Double(green), blue: Double(blue))
    }

    private static func color(_ rgb: MeeshyKitRGB) -> Color {
        Color(red: rgb.red, green: rgb.green, blue: rgb.blue)
    }

    private static func lightened(_ color: MeeshyKitRGB, toContrast ratio: Double,
                                  on background: MeeshyKitRGB) -> MeeshyKitRGB {
        let steps = stride(from: 0.0, through: 1.0, by: 0.02)
        let share = steps.first { MeeshyKitRGB.contrast(color.mixed(with: .white, share: $0), background) >= ratio } ?? 1
        return color.mixed(with: .white, share: share)
    }
}

/// **Le (@) du champ** (#22484) : il ouvre la même liste que taper « @ ».
/// Cible de 44 pt ; VoiceOver : « Mentionner ». Le texte saisi passe SOUS
/// l'icône sans être gêné (retour porteur 11) : l'icône est TRÈS
/// TRANSPARENTE, sans disque plein, le texte reste lisible à travers et le
/// champ n'est pas tronqué. Le glyphe garde l'encre lisible de l'accent
/// (`ComposerMentionDoorInk`), atténuée par `restingOpacity`.
struct ComposerMentionDoor: View {
    let accent: Color
    /// L'appui long : les membres les plus actifs (F5) ; `nil` ⇒ un simple bouton.
    var mostActive: ComposerMostActiveMentions? = nil
    /// L'ouverture et la fermeture du menu des plus actifs, que la barre lit pour garder le focus du champ.
    var onMenuPresentation: ((Bool) -> Void)? = nil
    let action: () -> Void

    static let diameter = ComposerFieldDoorGlyph.diameter
    static let restingOpacity = ComposerFieldDoorGlyph.restingOpacity

    var body: some View {
        door
            .buttonStyle(ComposerFieldDoorPressStyle())
            .accessibilityLabel(String(localized: "composer.mention.door", defaultValue: "Mentionner", bundle: .main))
            .modifier(ComposerMostActiveAccessibility(mentions: mostActive))
            .accessibilityShowsLargeContentViewer()
    }

    /// Toucher ouvre la liste ; avec `mostActive`, l'appui long ouvre le menu
    /// système (verre liquide là où l'iOS le dessine).
    @ViewBuilder private var door: some View {
        if let mostActive {
            Menu {
                ComposerMostActiveMenuItems(mentions: mostActive)
                    .onAppear { onMenuPresentation?(true) }
                    .onDisappear { onMenuPresentation?(false) }
            } label: {
                glyph
            } primaryAction: {
                action()
            }
            .menuStyle(.button)
        } else {
            Button {
                action()
            } label: {
                glyph
            }
        }
    }

    private var glyph: some View {
        ComposerFieldDoorGlyph(symbol: "at", accent: accent)
    }
}

/// **Le style des portes d'encre du champ** (#22693, #24651) : (@) et la baguette partagent UN glyphe — la
/// police du disque de 32 du kit, l'encre lisible de l'accent (`ComposerMentionDoorInk`) très transparente,
/// une cible de 44 pt de haut, aucun fond. Un effet armé (la baguette) prend sa couleur, pleine.
struct ComposerFieldDoorGlyph: View {
    let symbol: String
    let accent: Color
    var armed: Color? = nil
    @Environment(\.colorScheme) private var colorScheme

    static let diameter = CGFloat(MeeshyGlassButtonSize.s32.diameter)
    /// Assez pour être trouvée, assez peu pour que le texte se lise au travers.
    static let restingOpacity: Double = 0.28

    var body: some View {
        Image(systemName: symbol)
            .font(MeeshyGlassButtonRecipe.resolve(kind: .normal, size: .s32).glyphFont)
            .foregroundStyle(armed ?? ComposerMentionDoorInk(accent: ComposerMentionDoorInk.rgb(accent), isDark: colorScheme == .dark).inkColor)
            .opacity(armed == nil ? Self.restingOpacity : 1)
            .frame(width: Self.diameter, height: Self.diameter)
            .frame(width: ComposerBarMetrics.fieldDoorWidth, height: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
    }
}

/// L'appui d'une porte d'encre : le voile blanc d'appui du kit, posé sans animation.
struct ComposerFieldDoorPressStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.overlay {
            Circle()
                .fill(MeeshyColors.onMedia.opacity(configuration.isPressed ? MeeshyGlassButtonRecipe.pressVeilPressedOpacity : 0))
                .frame(width: ComposerFieldDoorGlyph.diameter, height: ComposerFieldDoorGlyph.diameter)
                .allowsHitTesting(false)
        }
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
                ForEach(ComposerMentionOrder.ordered(controller.suggestions, memberIds: memberIds)) { chip($0) }
            }
            .padding(.horizontal, ComposerFieldBandEmojiRow.edgeInset)
            .padding(.vertical, MeeshySpacing.xs)
        }
        .mask(ComposerFieldBandEmojiRow.edgeFade)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "composer.mention.row", defaultValue: "Personnes à mentionner", bundle: .main))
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
