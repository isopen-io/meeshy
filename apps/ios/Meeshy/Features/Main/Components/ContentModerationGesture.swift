import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le geste que la feuille de motif fait motiver** (#11535, #26974) : retirer
/// le contenu, ou changer la visibilité d'une publication. La feuille est la
/// même ; ses mots disent lequel des deux part.
enum ContentModerationGesture: Equatable, Sendable {
    case remove
    case audience(PostVisibility, ModerationReasonRule)

    var reasonRule: ModerationReasonRule {
        switch self {
        case .remove: return .required
        case .audience(_, let rule): return rule
        }
    }

    func titleKey(for kind: ContentRemovalKind) -> String {
        switch self {
        case .remove: return "moderation.removal.title.\(kind.rawValue)"
        case .audience(.private, _): return "moderation.private.title.\(kind == .story || kind == .reel ? kind.rawValue : "post")"
        case .audience: return "moderation.audience.title"
        }
    }

    func sheetTitle(for kind: ContentRemovalKind, count: Int) -> String {
        guard case .audience(let level, _) = self else { return kind.sheetTitle(count: count) }
        guard level == .private else {
            return String(format: String(localized: "moderation.audience.title", defaultValue: "Visibilité : %@", bundle: .main), level.label)
        }
        switch kind {
        case .reel: return String(localized: "moderation.private.title.reel", defaultValue: "Rendre ce réel privé", bundle: .main)
        case .story: return String(localized: "moderation.private.title.story", defaultValue: "Rendre cette story privée", bundle: .main)
        case .post, .message, .comment: return String(localized: "moderation.private.title.post", defaultValue: "Rendre cette publication privée", bundle: .main)
        }
    }

    var reasonLabel: String {
        switch self {
        case .remove: return String(localized: "moderation.removal.reason.label", defaultValue: "Motif du retrait", bundle: .main)
        case .audience(_, .required): return String(localized: "moderation.private.reason.label", defaultValue: "Motif", bundle: .main)
        case .audience: return String(localized: "moderation.audience.reason.optional", defaultValue: "Motif (facultatif)", bundle: .main)
        }
    }

    var reasonPlaceholder: String {
        switch self {
        case .remove: return String(localized: "moderation.removal.reason.placeholder", defaultValue: "Expliquez pourquoi ce contenu est retiré…", bundle: .main)
        case .audience(.private, _): return String(localized: "moderation.private.reason.placeholder", defaultValue: "Expliquez pourquoi cette publication devient privée…", bundle: .main)
        case .audience: return String(localized: "moderation.audience.reason.placeholder", defaultValue: "Expliquez ce changement de visibilité…", bundle: .main)
        }
    }

    var confirmLabel: String {
        switch self {
        case .remove: return String(localized: "moderation.removal.confirm", defaultValue: "Retirer", bundle: .main)
        case .audience: return String(localized: "moderation.audience.confirm", defaultValue: "Accepter", bundle: .main)
        }
    }

    static var removeLabel: String {
        String(localized: "moderation.removal.action", defaultValue: "Retirer", bundle: .main)
    }
}

/// **Le motif d'un changement de visibilité, selon le rang qui agit** (#26974).
/// Un motif ÉCRIT se valide toujours : trop court, il bloque, il n'est jamais
/// ignoré en silence. Un rôle illisible suit la règle la plus stricte.
enum ModerationReasonRule: Equatable, Sendable {
    /// MODERATOR, et tout retrait : motif exigé, auteur prévenu.
    case required
    /// ADMIN : motif facultatif, auteur prévenu dans les deux cas.
    case optional
    /// BIGBOSS : motif facultatif, auteur prévenu seulement s'il y en a un.
    case optionalSilent

    static func of(role: String?) -> ModerationReasonRule {
        switch PlatformRole(raw: role) {
        case .bigboss: return .optionalSilent
        case .admin: return .optional
        default: return .required
        }
    }

    func accepts(_ raw: String) -> Bool {
        guard !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return self != .required }
        return ContentRemovalPolicy.normalizedReason(raw) != nil
    }

    func tellsAuthor(reason: String?) -> Bool {
        self != .optionalSilent || reason != nil
    }

    var notice: String {
        switch self {
        case .required:
            return String(localized: "moderation.removal.author_notified", defaultValue: "L'auteur sera prévenu du motif.", bundle: .main)
        case .optional:
            return String(localized: "moderation.audience.author_notified.always", defaultValue: "L'auteur sera prévenu. Le motif est facultatif.", bundle: .main)
        case .optionalSilent:
            return String(localized: "moderation.audience.author_notified.optional", defaultValue: "Avec un motif, l'auteur est prévenu. Sans motif, il ne l'est pas.", bundle: .main)
        }
    }
}
