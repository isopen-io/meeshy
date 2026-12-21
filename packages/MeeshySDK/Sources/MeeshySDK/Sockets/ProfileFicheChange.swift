import Foundation

/// La FICHE qu'un pair sert à CE lecteur, poussée dans `user:updated` quand elle change (#24912) — contrat gateway
/// `ProfileFicheChanges` (`packages/shared/types/socketio-events/user.ts`).
///
/// La passerelle la compose pour chaque lecteur par les portes de la route de profil : présence et fuseau, ville et
/// adresses par son cercle. Le groupe voyage entier et se reconnaît à `voicePublic` ; une valeur à `null` (ou une
/// liste vide) dit « plus servi à toi », et la copie l'efface : garder l'ancienne ville après un cercle refermé
/// montrerait ce que la personne vient de retirer.
public struct ProfileFicheChange: Decodable, Sendable, Equatable {
    public let bio: String?
    public let profileDecor: ServedProfileDecor?
    public let voicePublic: Bool
    public let voiceSampleUrl: String?
    public let voiceSampleDurationMs: Int?
    public let voiceQuality: Double?
    public let city: String?
    public let addresses: ServedProfileAddresses
    public let lockedAddresses: ServedLockedAddresses
    public let timezone: String?

    enum CodingKeys: String, CodingKey {
        case bio, profileDecor, voicePublic, voiceSampleUrl, voiceSampleDurationMs, voiceQuality
        case city, addresses, lockedAddresses, timezone
    }

    init(
        bio: String?, profileDecor: ServedProfileDecor?, voicePublic: Bool,
        voiceSampleUrl: String?, voiceSampleDurationMs: Int?, voiceQuality: Double?,
        city: String?, addresses: ServedProfileAddresses, lockedAddresses: ServedLockedAddresses, timezone: String?
    ) {
        self.bio = bio
        self.profileDecor = profileDecor
        self.voicePublic = voicePublic
        self.voiceSampleUrl = voiceSampleUrl
        self.voiceSampleDurationMs = voiceSampleDurationMs
        self.voiceQuality = voiceQuality
        self.city = city
        self.addresses = addresses
        self.lockedAddresses = lockedAddresses
        self.timezone = timezone
    }

    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        bio = try container.decodeIfPresent(String.self, forKey: .bio)
        profileDecor = try container.decodeIfPresent(ServedProfileDecor.self, forKey: .profileDecor)
        voicePublic = try container.decodeIfPresent(Bool.self, forKey: .voicePublic) ?? false
        voiceSampleUrl = try container.decodeIfPresent(String.self, forKey: .voiceSampleUrl)
        voiceSampleDurationMs = try container.decodeIfPresent(Int.self, forKey: .voiceSampleDurationMs)
        voiceQuality = try container.decodeIfPresent(Double.self, forKey: .voiceQuality)
        city = try container.decodeIfPresent(String.self, forKey: .city)
        addresses = try container.decodeIfPresent(ServedProfileAddresses.self, forKey: .addresses) ?? ServedProfileAddresses([])
        lockedAddresses = try container.decodeIfPresent(ServedLockedAddresses.self, forKey: .lockedAddresses)
            ?? ServedLockedAddresses([])
        timezone = try container.decodeIfPresent(String.self, forKey: .timezone)
    }

    /// Le groupe est présent quand la charge porte sa clé témoin.
    static func decodeIfPresent(from changes: Decoder) throws -> ProfileFicheChange? {
        let container = try changes.container(keyedBy: CodingKeys.self)
        guard container.contains(.voicePublic) else { return nil }
        return try ProfileFicheChange(from: changes)
    }
}

extension MeeshyUser {
    /// Le compte avec sa fiche remplacée par celle qu'on vient de recevoir ; identité, rôle et réglages recopiés.
    func applyingFiche(_ fiche: ProfileFicheChange) -> MeeshyUser {
        MeeshyUser(
            id: id, username: username, email: email,
            firstName: firstName, lastName: lastName,
            displayName: displayName, bio: fiche.bio,
            avatar: avatar, avatarThumbHash: avatarThumbHash,
            banner: banner, bannerThumbHash: bannerThumbHash,
            role: role,
            systemLanguage: systemLanguage, regionalLanguage: regionalLanguage,
            isOnline: isOnline, lastActiveAt: lastActiveAt,
            createdAt: createdAt, updatedAt: updatedAt,
            blockedUserIds: blockedUserIds,
            isActive: isActive, deactivatedAt: deactivatedAt,
            isAnonymous: isAnonymous, isMeeshyer: isMeeshyer,
            phoneNumber: phoneNumber,
            emailVerifiedAt: emailVerifiedAt, phoneVerifiedAt: phoneVerifiedAt,
            customDestinationLanguage: customDestinationLanguage,
            autoTranslateEnabled: autoTranslateEnabled,
            deviceLocale: deviceLocale,
            timezone: fiche.timezone,
            registrationCountry: registrationCountry,
            profileCompletionRate: profileCompletionRate,
            signalIdentityKeyPublic: signalIdentityKeyPublic,
            voicePublic: fiche.voicePublic,
            voiceSampleUrl: fiche.voiceSampleUrl,
            voiceSampleDurationMs: fiche.voiceSampleDurationMs,
            voiceQuality: fiche.voiceQuality,
            activation: activation,
            profileDecor: fiche.profileDecor,
            addresses: fiche.addresses,
            city: fiche.city, cityCircle: cityCircle,
            profileAccentColor: profileAccentColor,
            lockedAddresses: fiche.lockedAddresses,
            openCommunities: openCommunities,
            acceptsFriendRequests: acceptsFriendRequests
        )
    }

    /// Une fiche non servie (`nil`) et une fiche servie vide se peignent pareil : aucune copie ne se réécrit pour ça.
    func showsSameFiche(as other: MeeshyUser) -> Bool {
        bio == other.bio && timezone == other.timezone
            && (voicePublic ?? false) == (other.voicePublic ?? false) && voiceSampleUrl == other.voiceSampleUrl
            && voiceSampleDurationMs == other.voiceSampleDurationMs && voiceQuality == other.voiceQuality
            && profileDecor == other.profileDecor && city == other.city
            && (addresses?.items ?? []) == (other.addresses?.items ?? [])
            && (lockedAddresses?.groups ?? []) == (other.lockedAddresses?.groups ?? [])
    }
}
