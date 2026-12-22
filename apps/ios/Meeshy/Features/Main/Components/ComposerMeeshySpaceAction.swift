import SwiftUI
import MeeshySDK
import MeeshyUI

/// **L'action de création d'une catégorie de l'onglet Meeshy** (#23205) : posée à droite de la recherche, elle
/// ouvre le parcours EXISTANT de l'hôte — la caméra du composer, l'enregistrement vocal de la barre, le composer
/// de publication, la nouvelle conversation. Une action que l'hôte ne permet pas est absente, jamais grisée.
nonisolated enum MeeshySpaceAction: String, CaseIterable, Sendable {
    case takePhoto, recordAudio, createStory, createReel, createPost, createConversation

    /// L'action de la catégorie, `nil` sans création propre ou quand l'hôte ne la permet pas.
    static func action(for filter: MeeshySpaceFilter, permitted: Set<MeeshySpaceAction>) -> MeeshySpaceAction? {
        guard let action = creation(of: filter), permitted.contains(action) else { return nil }
        return action
    }

    private static func creation(of filter: MeeshySpaceFilter) -> MeeshySpaceAction? {
        switch filter {
        case .media: return .takePhoto
        case .audios: return .recordAudio
        case .stories: return .createStory
        case .reels: return .createReel
        case .posts: return .createPost
        case .conversations: return .createConversation
        case .scenes, .documents, .links: return nil
        }
    }

    /// Ce que l'écrivain peut créer : un compte publie et ouvre une conversation ; la photo et l'audio suivent les
    /// portes de la conversation (médias visuels, enregistrement vocal).
    static func permitted(isRegistered: Bool, takesPhotos: Bool, recordsVoice: Bool) -> Set<MeeshySpaceAction> {
        var actions: Set<MeeshySpaceAction> = isRegistered ? [.createStory, .createReel, .createPost, .createConversation] : []
        if takesPhotos { actions.insert(.takePhoto) }
        if recordsVoice { actions.insert(.recordAudio) }
        return actions
    }

    /// La même loi lue sur ce que l'écrivain peut joindre dans la conversation.
    static func permitted(isRegistered: Bool, allowance: GuestAttachmentAllowance) -> Set<MeeshySpaceAction> {
        permitted(isRegistered: isRegistered, takesPhotos: allowance.offersVisualMedia, recordsVoice: allowance.offersVoiceRecording)
    }

    var symbol: String {
        switch self {
        case .takePhoto: return "camera"
        case .recordAudio: return "mic"
        case .createStory: return "plus.circle.dashed"
        case .createReel: return "play.rectangle"
        case .createPost: return "square.and.pencil"
        case .createConversation: return "plus.bubble"
        }
    }

    var label: String {
        switch self {
        case .takePhoto:
            return String(localized: "meeshySpace.action.takePhoto", defaultValue: "Prendre une photo", bundle: .main)
        case .recordAudio:
            return String(localized: "meeshySpace.action.recordAudio", defaultValue: "Enregistrer un audio", bundle: .main)
        case .createStory:
            return String(localized: "meeshySpace.action.createStory", defaultValue: "Créer une story", bundle: .main)
        case .createReel:
            return String(localized: "meeshySpace.action.createReel", defaultValue: "Créer un réel", bundle: .main)
        case .createPost:
            return String(localized: "meeshySpace.action.createPost", defaultValue: "Créer une publication", bundle: .main)
        case .createConversation:
            return String(localized: "meeshySpace.action.createConversation", defaultValue: "Créer une conversation", bundle: .main)
        }
    }
}

/// Ce que l'hôte permet et comment il ouvre chaque parcours ; absent, aucune action ne paraît.
struct ComposerMeeshySpaceActions {
    let permitted: Set<MeeshySpaceAction>
    let perform: (MeeshySpaceAction) -> Void
}

private struct ComposerMeeshySpaceActionsKey: EnvironmentKey {
    static let defaultValue: ComposerMeeshySpaceActions? = nil
}

extension EnvironmentValues {
    var composerMeeshySpaceActions: ComposerMeeshySpaceActions? {
        get { self[ComposerMeeshySpaceActionsKey.self] }
        set { self[ComposerMeeshySpaceActionsKey.self] = newValue }
    }
}

/// La rangée flottante d'une page de l'onglet Meeshy : la recherche (quand elle existe), puis l'action de la
/// puce montrée, ronde, à la hauteur du champ ; ni l'une ni l'autre, rien.
struct MeeshySpaceSearchRow<Field: View>: View {
    let showsField: Bool
    @ViewBuilder let field: () -> Field
    @Environment(\.composerMeeshyFilter) private var filter
    @Environment(\.composerMeeshySpaceActions) private var actions
    @Environment(\.composerPanelTint) private var tint
    @Environment(\.meeshySheetClose) private var closePanel

    private var action: MeeshySpaceAction? {
        guard let filter, let actions else { return nil }
        return MeeshySpaceAction.action(for: filter, permitted: actions.permitted)
    }

    var body: some View {
        if showsField || action != nil {
            HStack(spacing: MeeshySpacing.sm) {
                if showsField { field() } else { Spacer(minLength: 0) }
                if let action, let actions {
                    MeeshyGlassButton(systemImage: action.symbol, label: action.label, size: .s36, tone: .theme, tint: tint) {
                        closePanel?()
                        actions.perform(action)
                    }
                    .accessibilityIdentifier("composer.meeshy.action.\(action.rawValue)")
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xs)
        }
    }
}
