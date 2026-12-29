import SwiftUI
import MeeshySDK

// MARK: - La mention posée sur la scène (#26805)

/// **On cherche une personne, on la choisit, on touche une variante.** Les
/// variantes se montrent avant le choix, sur un spécimen, sans rien poser —
/// la grammaire de l'onglet Texte.
struct StickerMentionTab: View {
    @Binding var draft: Draft
    let grid: StickerSheetGridLayout
    let onPick: (UserSearchResult, SceneMentionVariant) -> Void

    /// Ce que l'auteur cherche et la personne retenue. La feuille le garde :
    /// aller voir un autre onglet n'efface rien.
    struct Draft {
        var query = ""
        var person: UserSearchResult?
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            StickerMentionField(query: $draft.query, chosen: $draft.person)
            LazyVGrid(columns: grid.items, alignment: .leading, spacing: 0) {
                ForEach(SceneMentionVariant.ordered) { variant in
                    cell(variant)
                }
            }
        }
        .padding(.top, 6)
    }

    private func cell(_ variant: SceneMentionVariant) -> some View {
        let handle = "@" + (draft.person?.username ?? Self.specimen)
        return Button {
            if let person = draft.person { onPick(person, variant) }
        } label: {
            SceneMentionVariantFace(handle: handle, look: variant.look, side: grid.cellSide)
        }
        .buttonStyle(.plain)
        .disabled(draft.person == nil)
        .opacity(draft.person == nil ? 0.55 : 1)
        .accessibilityLabel("\(variant.title) — \(handle)")
    }

    static var specimen: String {
        String(localized: "sticker.mention.specimen", defaultValue: "pseudo", bundle: .module)
    }
}

extension SceneMentionVariant {
    /// Le nom de la variante, tel que VoiceOver le dit.
    var title: String {
        switch id {
        case "brand": return String(localized: "sticker.mention.variant.brand", defaultValue: "Mention Meeshy", bundle: .module)
        case "light": return String(localized: "sticker.mention.variant.light", defaultValue: "Mention claire", bundle: .module)
        case "dark": return String(localized: "sticker.mention.variant.dark", defaultValue: "Mention sombre", bundle: .module)
        case "outline": return String(localized: "sticker.mention.variant.outline", defaultValue: "Mention en contour", bundle: .module)
        case "neon": return String(localized: "sticker.mention.variant.neon", defaultValue: "Mention néon", bundle: .module)
        default: return String(localized: "sticker.mention.variant.note", defaultValue: "Mention sur une note", bundle: .module)
        }
    }
}

// MARK: - Chercher la personne

/// Le champ et la rangée des personnes proposées : les contacts tout de suite,
/// l'annuaire ensuite — la règle des listes `@` (`MentionSuggestionsModel`).
struct StickerMentionField: View {
    @Binding var query: String
    @Binding var chosen: UserSearchResult?
    @StateObject private var model = MentionSuggestionsModel()
    @Environment(\.mentionContactsProvider) private var contactsProvider
    @Environment(\.meeshyPresenceResolver) private var presenceResolver

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(String(localized: "story.mention.search", defaultValue: "Rechercher une personne…", bundle: .module),
                      text: $query)
                .font(MeeshyFont.relative(15, weight: .medium, design: .rounded))
                .textFieldStyle(.plain)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.done)
                .padding(.horizontal, 14)
                .frame(minHeight: 44)
                .background(Capsule().fill(Color.primary.opacity(0.06)))
                .overlay(Capsule().stroke(Color.primary.opacity(0.10), lineWidth: 1))
            if model.candidates.isEmpty, !model.isSearching, !handle.isEmpty {
                Text(String(localized: "mention.suggestions.empty", defaultValue: "Aucune personne trouvée", bundle: .module))
                    .font(MeeshyFont.relative(12))
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, minHeight: Self.peopleHeight, alignment: .leading)
            } else {
                people
            }
        }
        .task {
            model.update(query: handle)
            await model.loadContactsIfNeeded(provider: contactsProvider)
        }
        .adaptiveOnChange(of: query) { _, _ in model.update(query: handle) }
    }

    /// La même hauteur avec ou sans résultat : les variantes ne sautent pas.
    private static let peopleHeight: CGFloat = 78
    /// L'anneau de la personne choisie, peint DERRIÈRE son avatar : ses badges restent visibles.
    private static let chosenRing: CGFloat = 3

    /// Ce qu'on cherche, le « @ » de tête retiré : l'auteur le tape souvent.
    private var handle: String { query.hasPrefix("@") ? String(query.dropFirst()) : query }

    private var people: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            LazyHStack(spacing: MeeshySpacing.md) {
                ForEach(model.candidates) { person in
                    personButton(person)
                }
            }
            .padding(.vertical, Self.chosenRing)
            .padding(.horizontal, Self.chosenRing)
        }
        .frame(height: Self.peopleHeight)
    }

    private func personButton(_ person: UserSearchResult) -> some View {
        let isChosen = person.id == chosen?.id
        return Button {
            chosen = isChosen ? nil : person
        } label: {
            VStack(spacing: 4) {
                MeeshyLivePresence {
                    MeeshyAvatar(name: person.displayName ?? person.username,
                                 context: .userListItem,
                                 avatarURL: person.avatar,
                                 presenceState: presenceResolver?(person.id) ?? person.servedPresence,
                                 ring: person.avatarRing)
                }
                .avatarCutout(isChosen ? MeeshyColors.brandPrimary : .clear, width: Self.chosenRing)
                Text("@\(person.username)")
                    .font(MeeshyFont.relative(11, weight: isChosen ? .semibold : .regular))
                    .foregroundStyle(isChosen ? Color.primary : Color.secondary)
                    .lineLimit(1)
                    .frame(width: 68)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(person.displayName ?? person.username)
        .accessibilityAddTraits(isChosen ? .isSelected : [])
    }
}

// MARK: - La vignette d'une variante

/// La mention telle qu'elle se posera : la police, l'encre, le fond, le liseré
/// et l'effet que la variante fixe — les attributs mêmes de l'objet texte.
struct SceneMentionVariantFace: View {
    let handle: String
    let look: SceneMentionLook
    let side: CGFloat

    private static let fontSize: CGFloat = 17

    /// Une couleur de l'objet qui sera posé ; blanche si la variante n'en fixe pas.
    private func paint(_ hex: String?) -> Color { Color(hex: hex ?? "FFFFFF") }

    private var radius: CGFloat {
        switch look.frameShape {
        case StoryTextFrameShape.pill.rawValue: return 100
        case StoryTextFrameShape.rectangle.rawValue: return 2
        default: return 6
        }
    }

    var body: some View {
        let ink = paint(look.textColor)
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        Text(handle)
            .font(storyFont(for: look.textStyle.flatMap(StoryTextStyle.init(rawValue:)) ?? .classic, size: Self.fontSize))
            .foregroundStyle(ink)
            .storyTextEffect(look.textEffect.flatMap(StoryTextEffect.init(rawValue:)) ?? .none,
                             fontSize: Self.fontSize, textColor: ink)
            .lineLimit(1)
            .minimumScaleFactor(0.5)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background { if let hex = look.backgroundHex { shape.fill(paint(hex)) } }
            .overlay {
                if (look.frameBorderWidth ?? 0) > 0 {
                    shape.strokeBorder(paint(look.frameBorderColor), lineWidth: 2)
                }
            }
            .padding(6)
            .frame(width: side, height: 64)
            // Le contour et le néon sont clairs : sans un sol de scène, ils
            // disparaîtraient sur une feuille claire.
            .background(RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(Color.black.opacity(look.backgroundHex == nil ? 0.55 : 0))
                .padding(4))
            .contentShape(Rectangle())
    }
}
