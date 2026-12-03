import Foundation

// MARK: - Friend Request

public struct FriendRequest: Codable, CacheIdentifiable, Identifiable, Sendable, Equatable {
    public let id: String
    public let senderId: String
    public let receiverId: String
    public let message: String?
    public let status: String
    public let sender: FriendRequestUser?
    public let receiver: FriendRequestUser?
    public let respondedAt: Date?
    public let createdAt: Date
    public let updatedAt: Date?
    /// Le cran visé (#13933) : `nil` = Ami, le sens historique d'une demande sans niveau.
    public let targetLevel: String?
    /// La langue d'origine du mot (#19460, servie par #19258) ; `nil` = un ancien serveur : le mot se lit tel quel.
    public let messageOriginalLanguage: String?
    /// La traduction du mot que la passerelle a élue pour le destinataire, sous forme d'entrée unique.
    public let messageTranslation: FriendRequestNoteTranslations?
    /// Les traductions du mot, par langue.
    public let messageTranslations: FriendRequestNoteTranslations?

    /// Toutes les traductions servies du mot, par langue en minuscules — la carte d'abord, l'entrée unique ensuite.
    public var noteTranslations: [String: String] {
        (messageTranslations?.texts ?? [:]).merging(messageTranslation?.texts ?? [:]) { kept, _ in kept }
    }

    /// Le cran que cette demande vise, ou `nil` quand la valeur servie est illisible : une
    /// demande qu'on ne sait pas lire reste une demande simple, jamais un cran inventé.
    public var requestedLevel: RelationLevel? {
        guard let targetLevel else { return .friend }
        let level = RelationLevel(wire: targetLevel)
        return level == .public ? nil : level
    }

    public init(
        id: String,
        senderId: String,
        receiverId: String,
        message: String? = nil,
        status: String,
        sender: FriendRequestUser? = nil,
        receiver: FriendRequestUser? = nil,
        respondedAt: Date? = nil,
        createdAt: Date,
        updatedAt: Date? = nil,
        targetLevel: String? = nil,
        messageOriginalLanguage: String? = nil,
        messageTranslation: FriendRequestNoteTranslations? = nil,
        messageTranslations: FriendRequestNoteTranslations? = nil
    ) {
        self.id = id
        self.senderId = senderId
        self.receiverId = receiverId
        self.message = message
        self.status = status
        self.sender = sender
        self.receiver = receiver
        self.respondedAt = respondedAt
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.targetLevel = targetLevel
        self.messageOriginalLanguage = messageOriginalLanguage
        self.messageTranslation = messageTranslation
        self.messageTranslations = messageTranslations
    }
}

extension FriendRequestUser: Equatable {
    public static func == (lhs: FriendRequestUser, rhs: FriendRequestUser) -> Bool {
        lhs.id == rhs.id
            && lhs.username == rhs.username
            && lhs.firstName == rhs.firstName
            && lhs.lastName == rhs.lastName
            && lhs.displayName == rhs.displayName
            && lhs.avatar == rhs.avatar
            && lhs.isOnline == rhs.isOnline
            && lhs.lastActiveAt == rhs.lastActiveAt
            && lhs.profileDecor == rhs.profileDecor
            && lhs.contactName == rhs.contactName
    }
}

public struct FriendRequestUser: Codable, CacheIdentifiable, Sendable, ProfileDecorWearer {
    public let id: String
    public let username: String
    public let firstName: String?
    public let lastName: String?
    public let displayName: String?
    public let avatar: String?
    public let isOnline: Bool?
    public let lastActiveAt: Date?
    /// Le contour d'avatar équipé (#10945), servi avec la personne. Additif et tolérant : absent
    /// (ancien serveur, aucun contour) ⇒ `nil` ; illisible ⇒ aucun contour (`avatarRing == nil`).
    public let profileDecor: ServedProfileDecor?
    /// Le nom personnel que LE LECTEUR donne à cette personne (#21418) : celui de son carnet
    /// d'adresses à la réconciliation, ou celui qu'il a choisi. Absent ou `null` ⇒ `nil`.
    public let contactName: String?

    /// Sans lui, un struct `public` sans initialiseur explicite ne reçoit
    /// qu'un memberwise init INTERNAL — inconstructible depuis un autre
    /// module (l'app, ses tests) alors que `FriendRequest` juste au-dessus
    /// en a un. Même patron, pour la même raison.
    public init(
        id: String,
        username: String,
        firstName: String? = nil,
        lastName: String? = nil,
        displayName: String? = nil,
        avatar: String? = nil,
        isOnline: Bool? = nil,
        lastActiveAt: Date? = nil,
        profileDecor: ServedProfileDecor? = nil,
        contactName: String? = nil
    ) {
        self.profileDecor = profileDecor
        self.contactName = contactName
        self.id = id
        self.username = username
        self.firstName = firstName
        self.lastName = lastName
        self.displayName = displayName
        self.avatar = avatar
        self.isOnline = isOnline
        self.lastActiveAt = lastActiveAt
    }

    public var name: String {
        displayName ?? [firstName, lastName].compactMap { $0 }.joined(separator: " ").nonEmpty ?? username
    }

    /// Le nom sous lequel le lecteur VOIT cette personne : son nom personnel s'il en a posé un,
    /// le nom de profil (`name`) sinon.
    public var shownName: String {
        ContactDisplayName.resolve(contactName: contactName, profileName: name)
    }

    /// La même personne sous un autre nom personnel ; `nil` le vide.
    public func withContactName(_ contactName: String?) -> FriendRequestUser {
        FriendRequestUser(
            id: id,
            username: username,
            firstName: firstName,
            lastName: lastName,
            displayName: displayName,
            avatar: avatar,
            isOnline: isOnline,
            lastActiveAt: lastActiveAt,
            profileDecor: profileDecor,
            contactName: contactName
        )
    }
}

// MARK: - Nom personnel d'un contact

/// La règle du nom personnel (#21418), en un site : ce qui s'affiche, et ce qui s'envoie.
public enum ContactDisplayName {
    /// La longueur maximale que la passerelle accepte, en unités UTF-16.
    public static let maxLength = 80

    /// Le nom affiché : le nom personnel s'il n'est pas vide une fois rogné, le nom de profil sinon.
    public static func resolve(contactName: String?, profileName: String) -> String {
        normalized(contactName ?? "") ?? profileName
    }

    /// Ce qu'une saisie devient avant de partir : rognée, bornée à `maxLength`, et `nil` quand
    /// il ne reste rien — une saisie vide VIDE le nom personnel.
    public static func normalized(_ raw: String) -> String? {
        var name = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while name.utf16.count > maxLength {
            name.removeLast()
        }
        let bounded = name.trimmingCharacters(in: .whitespacesAndNewlines)
        return bounded.isEmpty ? nil : bounded
    }

    /// Ce que le champ du dialogue montre à l'ouverture : le nom personnel actuel, VIDE quand
    /// il n'y en a pas — le nom de profil n'y est qu'un texte d'attente.
    public static func draft(contactName: String?) -> String {
        normalized(contactName ?? "") ?? ""
    }

    /// Ce qu'une validation du dialogue demande : rien quand la saisie redit le nom personnel
    /// actuel, sinon l'envoi du nom — `nil` quand le champ est vide, ce qui vide le nom personnel.
    public static func submission(input: String, current: String?) -> ContactNameSubmission {
        let requested = normalized(input)
        return requested == normalized(current ?? "") ? .unchanged : .send(requested)
    }
}

/// La décision d'une validation du dialogue de renommage (#21418).
public enum ContactNameSubmission: Sendable, Equatable {
    case unchanged
    case send(String?)
}

/// Le corps de `PUT /directory/people/{userId}/contact-name`. La clé `name` part TOUJOURS :
/// `null` vide le nom personnel, et la passerelle refuse un corps qui ne la porte pas.
public struct ContactNameUpdate: Encodable, Sendable, Equatable {
    public let name: String?

    public init(name: String?) {
        self.name = name
    }

    private enum CodingKeys: String, CodingKey {
        case name
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        guard let name else {
            try container.encodeNil(forKey: .name)
            return
        }
        try container.encode(name, forKey: .name)
    }
}

/// Ce que rend le renommage : le nom personnel que le serveur a retenu, `nil` s'il est vidé.
public struct ContactNameResult: Decodable, Sendable, Equatable {
    public let userId: String?
    public let contactName: String?

    public init(userId: String? = nil, contactName: String? = nil) {
        self.userId = userId
        self.contactName = contactName
    }
}

// MARK: - Send Friend Request

public struct SendFriendRequest: Encodable {
    public let receiverId: String
    public let message: String?
    /// Le cran visé (`ACQUAINTANCE|FRIEND|CLOSE|BLOOD`) ; absent = Ami. Omis du corps quand `nil`,
    /// donc une demande simple part exactement comme avant.
    public let targetLevel: String?

    public init(receiverId: String, message: String? = nil, targetLevel: String? = nil) {
        self.receiverId = receiverId
        self.message = message
        self.targetLevel = targetLevel
    }
}

// MARK: - Respond to Friend Request

/// L'ancienne forme — `{ status }` — que les trois ALIAS servent encore.
///
/// Elle ne dit que deux des quatre gestes. La route canonique porte une
/// ACTION (`FriendRequestAction`) ; ce type reste pour un appelant qui viserait
/// délibérément un alias.
public struct RespondFriendRequest: Encodable {
    public let status: String

    public init(accepted: Bool) {
        self.status = accepted ? "accepted" : "rejected"
    }
}

/// Le corps de `PATCH /directory/friend-requests/{id}` — un geste, un verbe.
///
/// Quatre gestes vivaient sur deux verbes et trois routes : `accept`,
/// `reject`, `cancel` (l'émetteur retire la sienne), `dismiss` (l'une ou
/// l'autre partie écarte la ligne).
public struct FriendRequestAction: Encodable {
    public let action: String

    public init(action: String) {
        self.action = action
    }
}

/// Ce que rendent `cancel` et `dismiss` — la ligne a DISPARU, il n'y a plus de
/// demande à décoder.
///
/// Décodé comme tel, et non en `[String: Bool]` : un type trop STRICT
/// transforme un succès serveur en échec client, ce que le dépôt a déjà payé
/// sur le déblocage — l'enregistrement d'outbox n'était jamais acquitté, et
/// l'écran affichait « impossible » sur un serveur qui avait écrit.
public struct FriendRequestActionResult: Decodable, Sendable {
    public let id: String?
    public let deleted: Bool?
    public let message: String?

    public init(id: String? = nil, deleted: Bool? = nil, message: String? = nil) {
        self.id = id
        self.deleted = deleted
        self.message = message
    }
}

// MARK: - Email Invitation

public struct EmailInvitationRequest: Encodable {
    public let email: String

    public init(email: String) {
        self.email = email
    }
}

public struct EmailInvitationResponse: Decodable {
    public let email: String
    public let sentAt: Date?
}

// MARK: - String Helper

private extension String {
    var nonEmpty: String? { isEmpty ? nil : self }
}
