import MeeshySDK
import MeeshyUI

/// Les conversations directes à l'écran et leur pair, pour une seule question : ce fil est-il celui d'une personne de
/// mon cercle de Sang ? Le mode fantôme ne s'y applique pas (#25217) : la coche de mes bulles y suit les accusés
/// servis au lieu d'être rabattue par mes propres réglages, et ma frappe comme ma présence dans le fil lui sont
/// annoncées — elle en est la seule destinataire.
///
/// Aucun verdict n'est gardé : le niveau se lit dans l'annuaire des cercles à chaque question, et retombe donc avec
/// lui. Un groupe n'y entre pas, même fait de Sangs — sa liste de membres n'est pas connue entière ici, et une coche
/// de groupe est un agrégat qui dirait aussi les autres.
@MainActor
final class BloodConversationDirectory {
    static let shared = BloodConversationDirectory()

    private var peers: [String: String] = [:]
    private let levels: @MainActor () -> AvatarCircleLevels

    init(levels: @escaping @MainActor () -> AvatarCircleLevels = { AvatarCircleDirectory.shared.levels }) {
        self.levels = levels
    }

    nonisolated deinit {}

    /// À faire AVANT que le fil ne configure ses rangées. Sans effet publié : un simple registre, que l'écriture
    /// répétée d'un même fil ne change pas.
    func note(_ conversation: MeeshyConversation) {
        let isDirect = conversation.type == .direct
        peers[conversation.id] = isDirect ? conversation.participantUserId.flatMap { $0.isEmpty ? nil : $0 } : nil
    }

    /// La forme que l'hôte emploie là où il pose le rapport de présence : il remet la conversation entière et reçoit
    /// son identifiant, si bien que le fil est connu avant sa première rangée sans une ligne de plus chez l'hôte.
    func noting(_ conversation: MeeshyConversation) -> String {
        note(conversation)
        return conversation.id
    }

    func isBloodThread(_ conversationId: String?) -> Bool {
        guard let conversationId, let peer = peers[conversationId] else { return false }
        return levels().level(for: peer) == .blood
    }

    /// Cette trace passe-t-elle dans ce fil, dans les deux sens ? Oui si je la partage, et toujours dans le fil d'un
    /// Sang : la coche de mes bulles y suit ses accusés, et ma frappe lui est annoncée.
    func isTraceOpen(_ kind: TraceKind, in conversationId: String?, privacy: PrivacyPreferences) -> Bool {
        privacy.sharesTrace(kind) || isBloodThread(conversationId)
    }
}
