import Foundation

// MARK: - User Model

public struct MeeshyUser: Codable, Identifiable, Sendable {
    public let id: String
    public let username: String
    public let email: String?
    public let firstName: String?
    public let lastName: String?
    public let displayName: String?
    public let bio: String?
    public let avatar: String?
    public let avatarThumbHash: String?
    public let banner: String?
    public let bannerThumbHash: String?
    public let role: String?
    public let systemLanguage: String?
    public let regionalLanguage: String?
    public let isOnline: Bool?
    public let lastActiveAt: String?
    public let createdAt: String?
    public let updatedAt: String?
    public let blockedUserIds: [String]?

    // Account status
    public let isActive: Bool?
    public let deactivatedAt: String?
    public let isAnonymous: Bool?
    public let isMeeshyer: Bool?
    public let phoneNumber: String?
    public let emailVerifiedAt: String?
    public let phoneVerifiedAt: String?

    // Translation preferences (from GET /users/:id)
    public let customDestinationLanguage: String?
    public let autoTranslateEnabled: Bool?

    /// Locale appareil propagée par le client (iOS `Locale.current.identifier`,
    /// web `Accept-Language`) et persistée serveur dans `User.deviceLocale`.
    ///
    /// 4e priorité Prisme Linguistique (`packages/shared/utils/conversation-helpers.ts`
    /// → `resolveUserLanguagesOrdered`). Optionnel — `nil` = client legacy
    /// n'ayant pas encore envoyé `X-Device-Locale`, l'app retombe alors sur les
    /// 3 préférences in-app + fallback `"fr"`.
    public let deviceLocale: String?

    // Profile enrichment
    public let timezone: String?
    public let registrationCountry: String?
    public let profileCompletionRate: Int?
    public let signalIdentityKeyPublic: String?

    // Voice profile (from GET /users/:id). Optional — rollout-safe: older
    // responses omit these fields, which decode to `nil` via synthesized Codable.
    public let voicePublic: Bool?
    public let voiceSampleUrl: String?
    public let voiceSampleDurationMs: Int?
    public let voiceQuality: Double?

    /// L'état d'activation du compte (#8239, loi #8238) — servi pour SOI
    /// seulement (connexion, `/auth/me`) ; `nil` sur une passerelle antérieure.
    public let activation: UserActivation?

    /// Le contour d'avatar et la bannière de design équipés (#10632), visibles des
    /// autres. `nil` = un ancien serveur ne le sert pas : le profil se rend comme avant.
    public let profileDecor: ServedProfileDecor?

    /// Les adresses que cette fiche me sert (#18863, face Liens #18871) ; `nil` = un ancien serveur, ou aucune ouverte
    /// à mon cercle. Jamais une adresse que mon cercle n'ouvre : le serveur filtre, le client ne fait que montrer.
    public let addresses: ServedProfileAddresses?

    /// La ville DÉCLARÉE (#18862) — un mot, jamais une position. Servie à un autre seulement si son cercle l'ouvre ;
    /// `nil` = un ancien serveur, aucune ville, ou un cercle qui ne m'ouvre pas : la fiche s'en passe.
    /// `$city.wasServed` dit si la réponse portait la clé, même à `null` (#22061).
    @ServedOptionalString public private(set) var city: String?
    /// Le cercle à partir duquel ma ville se lit, servi à MOI seul (`nil` = moi seul). Lu par `ProfileCity`.
    @ServedOptionalString public private(set) var cityCircle: String?

    /// La couleur d'accent CHOISIE de la vitrine (#19201, iOS #19391) : une teinte de `ProfileAccent.tones` en
    /// `#RRGGBB`. `nil` = automatique, un ancien serveur, ou une valeur hors liste : l'accent se calcule comme avant.
    public let profileAccentColor: String?

    /// Ce que mon cercle ne m'ouvre pas de ses adresses (#19444) : un compte par cercle, rien d'autre. `nil` = un
    /// ancien serveur : la face Liens s'en passe.
    public let lockedAddresses: ServedLockedAddresses?
    /// Ses communautés publiques, avec mon appartenance (#19444). `nil` = un ancien serveur : la section n'existe pas.
    public let openCommunities: ServedOpenCommunities?
    /// `false` = la personne ferme les nouvelles demandes d'ami (#19460, servi par #19258) : la fiche le dit et éteint
    /// « Demander à être amis ». `nil` = ouvert, ou un ancien serveur : la fiche se lit comme avant.
    public let acceptsFriendRequests: Bool?

    public init(
        id: String, username: String, email: String? = nil,
        firstName: String? = nil, lastName: String? = nil,
        displayName: String? = nil, bio: String? = nil,
        avatar: String? = nil, avatarThumbHash: String? = nil, banner: String? = nil, bannerThumbHash: String? = nil, role: String? = nil,
        systemLanguage: String? = nil, regionalLanguage: String? = nil,
        isOnline: Bool? = nil, lastActiveAt: String? = nil,
        createdAt: String? = nil, updatedAt: String? = nil,
        blockedUserIds: [String]? = nil,
        isActive: Bool? = nil, deactivatedAt: String? = nil,
        isAnonymous: Bool? = nil, isMeeshyer: Bool? = nil,
        phoneNumber: String? = nil,
        emailVerifiedAt: String? = nil, phoneVerifiedAt: String? = nil,
        customDestinationLanguage: String? = nil,
        autoTranslateEnabled: Bool? = nil,
        deviceLocale: String? = nil,
        timezone: String? = nil,
        registrationCountry: String? = nil,
        profileCompletionRate: Int? = nil,
        signalIdentityKeyPublic: String? = nil,
        voicePublic: Bool? = nil,
        voiceSampleUrl: String? = nil,
        voiceSampleDurationMs: Int? = nil,
        voiceQuality: Double? = nil,
        activation: UserActivation? = nil,
        profileDecor: ServedProfileDecor? = nil,
        addresses: ServedProfileAddresses? = nil,
        city: String? = nil,
        cityCircle: String? = nil,
        profileAccentColor: String? = nil,
        lockedAddresses: ServedLockedAddresses? = nil,
        openCommunities: ServedOpenCommunities? = nil,
        acceptsFriendRequests: Bool? = nil
    ) {
        self.id = id
        self.username = username
        self.email = email
        self.firstName = firstName
        self.lastName = lastName
        self.displayName = displayName
        self.bio = bio
        self.avatar = avatar
        self.avatarThumbHash = avatarThumbHash
        self.banner = banner
        self.bannerThumbHash = bannerThumbHash
        self.role = role
        self.systemLanguage = systemLanguage
        self.regionalLanguage = regionalLanguage
        self.isOnline = isOnline
        self.lastActiveAt = lastActiveAt
        self.createdAt = createdAt
        self.updatedAt = updatedAt
        self.blockedUserIds = blockedUserIds
        self.isActive = isActive
        self.deactivatedAt = deactivatedAt
        self.isAnonymous = isAnonymous
        self.isMeeshyer = isMeeshyer
        self.phoneNumber = phoneNumber
        self.emailVerifiedAt = emailVerifiedAt
        self.phoneVerifiedAt = phoneVerifiedAt
        self.customDestinationLanguage = customDestinationLanguage
        self.autoTranslateEnabled = autoTranslateEnabled
        self.deviceLocale = deviceLocale
        self.timezone = timezone
        self.registrationCountry = registrationCountry
        self.profileCompletionRate = profileCompletionRate
        self.signalIdentityKeyPublic = signalIdentityKeyPublic
        self.voicePublic = voicePublic
        self.voiceSampleUrl = voiceSampleUrl
        self.voiceSampleDurationMs = voiceSampleDurationMs
        self.voiceQuality = voiceQuality
        self.activation = activation
        self.profileDecor = profileDecor
        self.addresses = addresses
        self.city = city
        self.cityCircle = cityCircle
        self.profileAccentColor = profileAccentColor
        self.lockedAddresses = lockedAddresses
        self.openCommunities = openCommunities
        self.acceptsFriendRequests = acceptsFriendRequests
    }

    /// Le même compte avec un autre décor de profil (équipement optimiste, événement socket).
    public func withProfileDecor(_ decor: ServedProfileDecor?) -> MeeshyUser {
        MeeshyUser(
            id: id, username: username, email: email,
            firstName: firstName, lastName: lastName,
            displayName: displayName, bio: bio,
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
            timezone: timezone,
            registrationCountry: registrationCountry,
            profileCompletionRate: profileCompletionRate,
            signalIdentityKeyPublic: signalIdentityKeyPublic,
            voicePublic: voicePublic,
            voiceSampleUrl: voiceSampleUrl,
            voiceSampleDurationMs: voiceSampleDurationMs,
            voiceQuality: voiceQuality,
            activation: activation,
            profileDecor: decor,
            addresses: addresses,
            city: city, cityCircle: cityCircle,
            profileAccentColor: profileAccentColor,
            lockedAddresses: lockedAddresses,
            openCommunities: openCommunities,
            acceptsFriendRequests: acceptsFriendRequests
        )
    }

    /// Returns a new MeeshyUser with the specified profile fields replaced.
    /// `nil` arguments preserve the existing value (no erase) — matching the
    /// PATCH-style API contract used by the profile mutation endpoints.
    /// All other fields are carried over from `self`.
    public func withProfileChanges(
        displayName: String? = nil,
        bio: String? = nil,
        avatar: String? = nil,
        avatarThumbHash: String? = nil,
        banner: String? = nil,
        bannerThumbHash: String? = nil,
        voicePublic: Bool? = nil
    ) -> MeeshyUser {
        MeeshyUser(
            id: id, username: username, email: email,
            firstName: firstName, lastName: lastName,
            displayName: displayName ?? self.displayName,
            bio: bio ?? self.bio,
            avatar: avatar ?? self.avatar,
            avatarThumbHash: avatarThumbHash ?? self.avatarThumbHash,
            banner: banner ?? self.banner,
            bannerThumbHash: bannerThumbHash ?? self.bannerThumbHash,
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
            timezone: timezone,
            registrationCountry: registrationCountry,
            profileCompletionRate: profileCompletionRate,
            signalIdentityKeyPublic: signalIdentityKeyPublic,
            voicePublic: voicePublic ?? self.voicePublic,
            voiceSampleUrl: voiceSampleUrl,
            voiceSampleDurationMs: voiceSampleDurationMs,
            voiceQuality: voiceQuality,
            activation: activation,
            profileDecor: profileDecor,
            addresses: addresses,
            city: city, cityCircle: cityCircle,
            profileAccentColor: profileAccentColor,
            lockedAddresses: lockedAddresses,
            openCommunities: openCommunities,
            acceptsFriendRequests: acceptsFriendRequests
        )
    }

    /// Ordered list of preferred content languages for the Prisme Linguistique.
    /// Resolution order:
    /// 1. `systemLanguage`             — primary in-app preference
    /// 2. `regionalLanguage`           — secondary in-app preference
    /// 3. `customDestinationLanguage`  — per-conversation override
    /// 4. `deviceLocale`               — OS-level locale (4th priority)
    /// 5. `"fr"`                       — ultimate fallback when everything is `nil`
    ///
    /// System / regional / custom languages preserve their original casing so
    /// downstream consumers that match against language tags case-sensitively
    /// keep working. `deviceLocale` is normalised via `normalizeLanguageCode`
    /// because it arrives as `"fr_FR"` / `"zh-Hant-HK"` and needs to collapse
    /// to ISO 639-1 for NLLB-200 matching. Dedup is case-insensitive so a
    /// device locale that resolves to an already-listed code is dropped.
    public var preferredContentLanguages: [String] {
        var preferred: [String] = []
        let appendIfDistinct: (String?) -> Void = { code in
            guard let code, !code.isEmpty else { return }
            if preferred.contains(where: { $0.caseInsensitiveCompare(code) == .orderedSame }) {
                return
            }
            preferred.append(code)
        }
        appendIfDistinct(systemLanguage)
        appendIfDistinct(regionalLanguage)
        appendIfDistinct(customDestinationLanguage)
        appendIfDistinct(Self.normalizeLanguageCode(deviceLocale))
        if preferred.isEmpty {
            preferred.append("fr")
        }
        return preferred
    }

    /// Normalise un identifier de langue vers un code supporté par Meeshy.
    ///
    /// Préserve les codes supportés tels quels — y compris les codes ISO 639-3
    /// des langues sans équivalent 639-1 (`"bas"`, `"dua"`, `"ewo"`), qui NE
    /// doivent jamais être tronqués à 2 lettres (`"bas"` → `"ba"` = Bachkir,
    /// langue sans rapport, casserait la résolution du Prisme Linguistique).
    /// Un ISO 639-2/639-3 sans entrée Meeshy est réduit à son ISO 639-1 via la
    /// table EXPLICITE `iso639ReductionMap` (`"eng"` → `"en"`, `"spa"` → `"es"`,
    /// `"swe"` → `"sv"`), JAMAIS par troncature aveugle : `"swe"` (Suédois) ne
    /// devient pas `"sw"` (Swahili) et `"fil"` (Filipino, sans équivalent 639-1)
    /// n'est PAS mappé sur `"fi"` (Finnois) mais rejeté (`nil`).
    ///
    /// Miroir Swift de `normalizeLanguageCode` :
    /// - `packages/shared/utils/language-normalize.ts` (source de vérité TS)
    /// - `ConversationLanguagePreferences.normalize` (app iOS)
    ///
    /// Toute évolution de la logique de normalisation DOIT toucher les trois
    /// sites pour préserver la symétrie cross-platform.
    public static func normalizeLanguageCode(_ input: String?) -> String? {
        guard let raw = input?.trimmingCharacters(in: .whitespacesAndNewlines),
              raw.count >= 2 else { return nil }
        let primary = raw
            .split(whereSeparator: { $0 == "-" || $0 == "_" })
            .first?
            .lowercased() ?? ""
        guard primary.count >= 2,
              primary.allSatisfy({ $0.isLetter && $0.isASCII }) else {
            return nil
        }

        // Un code supporté (2 ou 3 lettres, ex. "bas") est renvoyé tel quel.
        if LanguageData.supportedCodeSet.contains(primary) {
            return primary
        }

        // ISO 639-2/639-3 sans entrée Meeshy directe : réduction via table
        // EXPLICITE (jamais par troncature — `"fil"` → `"fi"`, `"swe"` → `"sw"`
        // étaient des collisions silencieuses). Cible re-validée contre les codes
        // supportés. Miroir de `ISO_639_3_TO_1` (language-normalize.ts, TS SSOT).
        if primary.count > 2 {
            guard let reduced = Self.iso639ReductionMap[primary],
                  LanguageData.supportedCodeSet.contains(reduced) else { return nil }
            return reduced
        }

        // Alias ISO 639-1 DÉPRÉCIÉ (`iw`/`in`/`ji`) : réduit vers le code canonique
        // courant, re-validé contre les codes supportés (comme le chemin 3-lettres).
        // La JVM normalise `he→iw`, `id→in`, `yi→ji` ; un client Android émet donc
        // `iw` sur une locale hébraïque, qui verbatim ne matcherait aucune trad `he`.
        // Miroir de `LEGACY_ISO_639_1` (language-normalize.ts, TS SSOT).
        if let legacy = Self.legacyISO6391Map[primary] {
            return LanguageData.supportedCodeSet.contains(legacy) ? legacy : nil
        }

        // Code 2-lettres inconnu : conservé (comportement historique).
        return primary
    }

    /// La clé canonique sous laquelle deux identifiants de langue sont considérés
    /// comme LA MÊME — pour la déduplication et le rapprochement de clés du Prisme.
    ///
    /// Miroir FIDÈLE de `normalizeLanguageForDedup`
    /// (`packages/shared/utils/language-normalize.ts`, SSOT TS) et de
    /// `LanguageCodeNormalizer.normalizeForDedup`
    /// (`apps/android/core/model/.../lang/LanguageCodeNormalizer.kt`) :
    /// `normalizeLanguageCode` d'abord, sinon le SOUS-TAG PRIMAIRE lowercased
    /// (région strippée), sinon la chaîne entière lowercased. TOTALE — ne rend
    /// jamais `nil`, parce qu'une comparaison doit produire une clé pour CHAQUE
    /// jeton qu'on lui donne, même ceux que `normalizeLanguageCode` rejette.
    ///
    /// Le REPLI strippe la région pour TOUT code, pas seulement ceux que
    /// `normalizeLanguageCode` sait réduire. Sans lui, un code HORS CATALOGUE
    /// tagué région (`"yue-HK"`, Cantonais absent du catalogue Meeshy)
    /// canoniserait vers `"yue-hk"` avec un `.lowercased()` brut et ne
    /// matcherait pas un `"yue"` — comptant pour deux langues distinctes et
    /// rétrogradant la langue PRIMAIRE du lecteur : la violation exacte du
    /// Prisme (#3) que le rapprochement de clés combat. Les miroirs TS/Kotlin
    /// strippent déjà la région au repli ; ce site alignait un `.lowercased()`
    /// verbatim, seul divergent des trois.
    ///
    /// Toute évolution DOIT toucher les TROIS sites (TS + Kotlin + Swift).
    public static func normalizeLanguageForDedup(_ code: String) -> String {
        if let normalized = normalizeLanguageCode(code) { return normalized }
        let primary = code
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(omittingEmptySubsequences: false, whereSeparator: { $0 == "-" || $0 == "_" })
            .first.map { $0.lowercased() } ?? ""
        return primary.isEmpty ? code.lowercased() : primary
    }

    /// « fr » et « fr-FR » nomment la même langue.
    public static func isSameLanguage(_ language: String, _ other: String) -> Bool {
        normalizeLanguageForDedup(language) == normalizeLanguageForDedup(other)
    }

    /// Table de réduction des codes ISO 639-1 DÉPRÉCIÉS vers leur code canonique
    /// courant (miroir de `LEGACY_ISO_639_1` dans
    /// `packages/shared/utils/language-normalize.ts`). `iw`/`in`/`ji` sont les
    /// anciens codes de l'hébreu/indonésien/yiddish, encore émis par la JVM
    /// (`java.util.Locale.getLanguage()` : `he→iw`, `id→in`, `yi→ji`). Chaque cible
    /// est re-validée contre les codes supportés. Toute évolution DOIT toucher les
    /// deux sites (TS + Swift).
    private static let legacyISO6391Map: [String: String] = [
        "iw": "he", "in": "id", "ji": "yi"
    ]

    /// Table de réduction ISO 639-2/639-3 → ISO 639-1 (miroir de `ISO_639_3_TO_1`
    /// dans `packages/shared/utils/language-normalize.ts`). Couvre les variantes
    /// 639-2/T ET 639-2/B qui diffèrent (`deu`/`ger`, `fra`/`fre`, `zho`/`chi`…).
    /// Tout code 3-lettres absent (dont `"fil"`, `"tgl"`) est rejeté — jamais
    /// tronqué. Toute évolution DOIT toucher les deux sites (TS + Swift).
    private static let iso639ReductionMap: [String: String] = [
        "afr": "af", "amh": "am", "ara": "ar", "ben": "bn", "bul": "bg",
        "ces": "cs", "cze": "cs", "dan": "da", "deu": "de", "ger": "de",
        "ell": "el", "gre": "el", "eng": "en", "ewe": "ee", "fas": "fa", "per": "fa",
        "fin": "fi", "fra": "fr", "fre": "fr", "hau": "ha", "heb": "he", "hin": "hi",
        "hrv": "hr", "hun": "hu", "hye": "hy", "arm": "hy", "ibo": "ig", "ind": "id",
        "ita": "it", "jpn": "ja", "kin": "rw", "kor": "ko", "lin": "ln", "lit": "lt",
        "lug": "lg", "mlg": "mg", "msa": "ms", "may": "ms", "nld": "nl", "dut": "nl",
        "nor": "no", "nya": "ny", "orm": "om", "pol": "pl", "por": "pt", "ron": "ro",
        "rum": "ro", "run": "rn", "rus": "ru", "sna": "sn", "som": "so", "spa": "es",
        "swa": "sw", "swe": "sv", "tha": "th", "tir": "ti", "tur": "tr", "ukr": "uk",
        "urd": "ur", "vie": "vi", "wol": "wo", "xho": "xh", "yor": "yo", "zho": "zh",
        "chi": "zh", "zul": "zu"
    ]
}

// MARK: - CacheIdentifiable Conformance

extension MeeshyUser: CacheIdentifiable {}
