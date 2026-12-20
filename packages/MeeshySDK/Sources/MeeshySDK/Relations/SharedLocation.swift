import Foundation

// LE PARTAGE TEMPORAIRE DE POSITION À DES PERSONNES (#14109, #16980), côté RÉCEPTION sur iOS (#16983).
// Le contrat est `packages/shared/types/shared-location.ts` ; ce fichier en est la lecture Swift. La passerelle a déjà
// tronqué chaque position à la précision que son émetteur m'a donnée (exacte, quartier, ville) : un flou arrive posé au
// centre de sa maille, avec le rayon du cercle à dessiner. Ce décodeur ne garde que les champs du contrat, bornés comme
// le serveur les borne : une coordonnée hors du globe, une précision inconnue ou un rayon absurde ne traversent jamais
// jusqu'à la carte, et la précision réelle de l'appareil émetteur n'a pas de champ où se poser.

public enum SharedLocationContract {
    /// `SHARED_LOCATION_DURATIONS_MINUTES` : un partage dure au plus 8 h ; une échéance plus lointaine est bornée.
    public static let maxLifetime: TimeInterval = 8 * 3600
    /// `SHARED_LOCATION_EXACT_MIN_RADIUS_METERS` : même `exact`, le cercle ne descend pas sous 10 m.
    public static let exactMinRadiusMeters: Double = 10
    /// `sharedLocationPositionSchema.accuracy` : au-delà, le rayon servi n'a plus de sens.
    public static let maxRadiusMeters: Double = 100_000
    /// `SHARED_LOCATION_RECIPIENT_DEADLINE_MAX_SECONDS` : l'échéance d'une personne ne dépasse jamais 8 h (#18205).
    public static let recipientDeadlineMaxSeconds = 8 * 3600
}

/// `SHARED_LOCATION_PRECISIONS` : ce que l'émetteur a choisi de me montrer.
public enum SharedLocationPrecision: String, Sendable, Equatable, CaseIterable {
    case exact
    case neighborhood
    case city
}

/// `location:share-changed` — la position d'UNE personne, déjà tronquée pour MOI.
public struct SharedLocationChanged: Decodable, Sendable, Equatable {
    public let userId: String
    public let latitude: Double
    public let longitude: Double
    public let precision: SharedLocationPrecision
    public let radiusMeters: Double
    public let updatedAt: Date
    public let expiresAt: Date
    /// `circle` (#17966), ADDITIF : le cercle d'où vient l'émetteur POUR MOI (Ami, Proche, Sang). Un serveur antérieur
    /// ne le sert pas, une valeur hors des trois cercles se lit comme absente : la carte dessine alors un marqueur neutre.
    public let circle: RelationLevel?
    /// `motion` (#19887), ADDITIF : servi au seul lecteur à la précision exacte. Absent, inconnu ou illisible : `nil`,
    /// et la position se lit quand même.
    public let motion: SharedLocationMotion?
    /// `arrival` (#24706, lu sur iOS par #24806), ADDITIF : servi au seul lecteur exact. Absent ou illisible : `nil`, et
    /// la position se lit quand même ; le direct REMPLACE la position entière, donc un envoi sans arrivée l'efface.
    public let arrival: SharedLocationArrival?

    public init(userId: String, latitude: Double, longitude: Double, precision: SharedLocationPrecision,
                radiusMeters: Double, updatedAt: Date, expiresAt: Date, circle: RelationLevel? = nil,
                motion: SharedLocationMotion? = nil, arrival: SharedLocationArrival? = nil) {
        self.userId = userId
        self.latitude = latitude
        self.longitude = longitude
        self.precision = precision
        self.radiusMeters = min(SharedLocationContract.maxRadiusMeters, max(SharedLocationContract.exactMinRadiusMeters, radiusMeters))
        self.updatedAt = updatedAt
        self.expiresAt = expiresAt
        self.circle = circle.flatMap { SharedLocationCircle.served.contains($0) ? $0 : nil }
        self.motion = motion
        self.arrival = arrival
    }

    /// La durée de vie servie, bornée par le contrat : une échéance absurde ne garde jamais une position affichée.
    public var lifetime: TimeInterval {
        min(SharedLocationContract.maxLifetime, max(0, expiresAt.timeIntervalSince(updatedAt)))
    }

    private enum CodingKeys: String, CodingKey { case userId, latitude, longitude, precision, radiusMeters, updatedAt, expiresAt, circle, motion, arrival }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard (try? SharedLocationGhost(from: decoder)) == nil else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "position en pause (fantôme)")
        }
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let latitude = try c.decode(Double.self, forKey: .latitude)
        let longitude = try c.decode(Double.self, forKey: .longitude)
        guard latitude.isFinite, longitude.isFinite, abs(latitude) <= 90, abs(longitude) <= 180 else {
            throw DecodingError.dataCorruptedError(forKey: .latitude, in: c, debugDescription: "coordonnée hors du globe")
        }
        guard let precision = SharedLocationPrecision(rawValue: try c.decode(String.self, forKey: .precision)) else {
            throw DecodingError.dataCorruptedError(forKey: .precision, in: c, debugDescription: "précision inconnue")
        }
        let radius = try c.decode(Double.self, forKey: .radiusMeters)
        guard radius.isFinite, radius >= 0 else {
            throw DecodingError.dataCorruptedError(forKey: .radiusMeters, in: c, debugDescription: "rayon illisible")
        }
        guard let updatedAt = WireDate.date(from: try c.decode(String.self, forKey: .updatedAt)),
              let expiresAt = WireDate.date(from: try c.decode(String.self, forKey: .expiresAt)) else {
            throw DecodingError.dataCorruptedError(forKey: .updatedAt, in: c, debugDescription: "instant illisible")
        }
        let circle = ((try? c.decodeIfPresent(String.self, forKey: .circle)) ?? nil).flatMap(RelationLevel.init(rawValue:))
        let motion = ((try? c.decodeIfPresent(String.self, forKey: .motion)) ?? nil).flatMap(SharedLocationMotion.init(rawValue:))
        let arrival = (try? c.decodeIfPresent(SharedLocationArrival.self, forKey: .arrival)) ?? nil
        self.init(userId: userId, latitude: latitude, longitude: longitude, precision: precision,
                  radiusMeters: radius, updatedAt: updatedAt, expiresAt: expiresAt, circle: circle, motion: motion,
                  arrival: arrival)
    }
}

/// `SHARED_LOCATION_CIRCLES` : les seuls cercles d'où une position peut venir.
public enum SharedLocationCircle {
    public static let served: Set<RelationLevel> = [.friend, .close, .blood]
}

/// `location:share-ended` — le partage de cette personne s'arrête chez moi (arrêt, baisse sous Ami, blocage, retrait).
/// `reason` (#24976), ADDITIF : `.stopped` quand elle a ARRÊTÉ son partage, seule fin dont je garde le dernier point.
/// Absente ou inconnue : `nil`, et rien n'est gardé.
public struct SharedLocationEnded: Decodable, Sendable, Equatable {
    public let userId: String
    public let reason: SharedLocationEndReason?

    public init(userId: String, reason: SharedLocationEndReason? = nil) {
        self.userId = userId
        self.reason = reason
    }

    private enum CodingKeys: String, CodingKey { case userId, reason }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        userId = try c.decode(String.self, forKey: .userId)
        reason = (try? c.decodeIfPresent(String.self, forKey: .reason)).flatMap(SharedLocationEndReason.init(rawValue:))
    }
}

public enum SharedLocationEndReason: String, Sendable, Equatable {
    case stopped
}

/// Une personne qui me partageait sa position et l'a mise EN PAUSE par son mode fantôme (#19562, chaîne serveur
/// #19304). ADDITIF : un élément `{ userId, paused: "ghost", circle? }` (ou `ghost: true`) de `GET /relations/locations`.
/// Il ne porte que QUI et de quel cercle : aucune coordonnée, aucun instant, aucune précision n'a de champ où se poser,
/// même si le serveur en servait. Un serveur qui ne le sert pas ne montre personne en fantôme.
public struct SharedLocationGhost: Decodable, Sendable, Equatable, Identifiable {
    public let userId: String
    public let circle: RelationLevel?

    public var id: String { userId }

    public init(userId: String, circle: RelationLevel? = nil) {
        self.userId = userId
        self.circle = circle.flatMap { SharedLocationCircle.served.contains($0) ? $0 : nil }
    }

    private enum CodingKeys: String, CodingKey { case userId, paused, ghost, circle }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let paused = (try? c.decodeIfPresent(String.self, forKey: .paused)) ?? nil
        let flagged = (try? c.decodeIfPresent(Bool.self, forKey: .ghost)) ?? nil
        guard paused == "ghost" || flagged == true else {
            throw DecodingError.dataCorruptedError(forKey: .paused, in: c, debugDescription: "pas en fantôme")
        }
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let circle = ((try? c.decodeIfPresent(String.self, forKey: .circle)) ?? nil).flatMap(RelationLevel.init(rawValue:))
        self.init(userId: userId, circle: circle)
    }
}

/// `GET /relations/locations` — les partages servis à MOI, déjà tronqués, et ceux qui sont en pause par fantôme. Un
/// élément illisible est écarté, il ne fait pas tomber le rattrapage ; une personne servie à la fois en position et en
/// fantôme est un fantôme (la pause l'emporte : aucune position ne s'affiche d'elle).
public struct SharedLocationSnapshot: Decodable, Sendable, Equatable {
    public let items: [SharedLocationChanged]
    public let ghosts: [SharedLocationGhost]
    /// `include=known` (« Tu es où ? », #23175) : la dernière position connue de chacun, sans celles des personnes
    /// déjà servies en direct ou en fantôme. Vide quand la passerelle ne la sert pas (client ou serveur antérieur).
    public let known: [LocationKnownPosition]
    /// `include=forgotten` (#24979) : ce que j'ai à oublier de chacun (fantôme, blocage, baisse de cercle). Il n'efface
    /// jamais `items` : une position servie en direct vient d'un partage postérieur. Vide d'un serveur antérieur.
    public let forgotten: [SharedLocationForgotten]

    public init(items: [SharedLocationChanged], ghosts: [SharedLocationGhost] = [], known: [LocationKnownPosition] = [],
                forgotten: [SharedLocationForgotten] = []) {
        let paused = Set(ghosts.map(\.userId))
        self.items = items.filter { !paused.contains($0.userId) }
        self.ghosts = ghosts
        self.known = LocationKnownPosition.shown(known, excluding: paused.union(items.map(\.userId)))
        self.forgotten = forgotten
    }

    private enum CodingKeys: String, CodingKey { case items, known, forgotten }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let lenient = (try? c.decodeIfPresent([Lenient].self, forKey: .items)) ?? nil
        let known = (try? c.decodeIfPresent([LenientKnown].self, forKey: .known)) ?? nil
        let forgotten = (try? c.decodeIfPresent([LenientForgotten].self, forKey: .forgotten)) ?? nil
        self.init(items: (lenient ?? []).compactMap(\.position), ghosts: (lenient ?? []).compactMap(\.ghost),
                  known: (known ?? []).compactMap(\.position), forgotten: (forgotten ?? []).compactMap(\.entry))
    }

    private struct LenientForgotten: Decodable {
        let entry: SharedLocationForgotten?

        init(from decoder: Decoder) throws {
            entry = try? SharedLocationForgotten(from: decoder)
        }
    }

    private struct LenientKnown: Decodable {
        let position: LocationKnownPosition?

        init(from decoder: Decoder) throws {
            position = try? LocationKnownPosition(from: decoder)
        }
    }

    private struct Lenient: Decodable {
        let position: SharedLocationChanged?
        let ghost: SharedLocationGhost?

        init(from decoder: Decoder) throws {
            ghost = try? SharedLocationGhost(from: decoder)
            position = ghost == nil ? try? SharedLocationChanged(from: decoder) : nil
        }
    }
}

/// L'emprise visible d'une carte, au format que la passerelle lit (`bbox=minLon,minLat,maxLon,maxLat`). Elle est
/// normalisée à la construction : une emprise inversée ou hors du globe n'existe pas (`nil`), le serveur la refuserait.
public struct SharedLocationBounds: Sendable, Equatable {
    public let minLongitude: Double
    public let minLatitude: Double
    public let maxLongitude: Double
    public let maxLatitude: Double

    public init?(minLongitude: Double, minLatitude: Double, maxLongitude: Double, maxLatitude: Double) {
        let values = [minLongitude, minLatitude, maxLongitude, maxLatitude]
        guard values.allSatisfy(\.isFinite),
              abs(minLatitude) <= 90, abs(maxLatitude) <= 90,
              abs(minLongitude) <= 180, abs(maxLongitude) <= 180,
              minLatitude <= maxLatitude, minLongitude <= maxLongitude else { return nil }
        self.minLongitude = minLongitude
        self.minLatitude = minLatitude
        self.maxLongitude = maxLongitude
        self.maxLatitude = maxLatitude
    }

    /// La valeur de `bbox`, dans l'ordre que lit `parseBbox` côté passerelle.
    public var queryValue: String {
        [minLongitude, minLatitude, maxLongitude, maxLatitude].map { String($0) }.joined(separator: ",")
    }

    /// Le serveur filtre sur la position SERVIE : la même règle départage ce que le rattrapage fait foi.
    public func contains(latitude: Double, longitude: Double) -> Bool {
        (minLatitude...maxLatitude).contains(latitude) && (minLongitude...maxLongitude).contains(longitude)
    }
}

// MARK: - MON partage, tel que la passerelle le sert (#18389, #18578)

/// `location:share-own-changed` — sans charge : MON partage a changé sur la passerelle (démarré, remplacé, arrêté), sur
/// cet appareil ou sur un autre du compte. L'appareil relit `GET /relations/locations/mine` et s'y recale.
public struct SharedLocationOwnChanged: Decodable, Sendable, Equatable {
    public init() {}
}

/// Une personne à qui la passerelle sert MA position : qui, à quelle précision, jusqu'à quand. Jamais une position.
public struct SharedLocationOwnRecipient: Decodable, Sendable, Equatable {
    public let userId: String
    public let precision: SharedLocationPrecision
    public let expiresAt: Date

    public init(userId: String, precision: SharedLocationPrecision, expiresAt: Date) {
        self.userId = userId
        self.precision = precision
        self.expiresAt = expiresAt
    }

    private enum CodingKeys: String, CodingKey { case userId, precision, expiresAt }

    /// Une précision inconnue se relit comme la ville (on ouvre plus, jamais l'inverse) ; un identifiant vide ou une
    /// échéance illisible rend la personne illisible, et le cliché l'écarte. `expiresAt: null` : un partage sans fin
    /// (#19616), lu `SharedLocationShareTerm.openEndedDeadline` ; une clé absente reste illisible.
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let userId = try c.decode(String.self, forKey: .userId).trimmingCharacters(in: .whitespacesAndNewlines)
        guard !userId.isEmpty else {
            throw DecodingError.dataCorruptedError(forKey: .userId, in: c, debugDescription: "userId vide")
        }
        let precision = (try? c.decode(String.self, forKey: .precision)).flatMap(SharedLocationPrecision.init(rawValue:)) ?? .city
        guard try !c.decodeNil(forKey: .expiresAt) else {
            self.init(userId: userId, precision: precision, expiresAt: SharedLocationShareTerm.openEndedDeadline)
            return
        }
        guard let expiresAt = WireDate.date(from: try c.decode(String.self, forKey: .expiresAt)) else {
            throw DecodingError.dataCorruptedError(forKey: .expiresAt, in: c, debugDescription: "instant illisible")
        }
        self.init(userId: userId, precision: precision, expiresAt: expiresAt)
    }
}

/// `GET /relations/locations/mine` — MON partage en cours, tel que la passerelle le sert. Un partage par compte : c'est
/// lui qui fait foi, pour chacun des appareils du compte. Une personne illisible est écartée sans faire tomber le cliché ;
/// une réponse SANS liste lisible n'est pas « plus rien n'est partagé » mais « je ne sais pas » : elle échoue, et
/// l'appareil garde sa liste et ses « Arrêter » (iso `decodeOwnSharedLocation` du web).
public struct SharedLocationOwnSnapshot: Decodable, Sendable, Equatable {
    public let recipients: [SharedLocationOwnRecipient]
    /// La batterie accompagne-t-elle le partage (#19204) ? `nil` : la passerelle ne le dit pas (aucun partage, ou
    /// passerelle antérieure) — jamais lu comme « non ».
    public let shareBattery: Bool?
    /// La passerelle accepte-t-elle un point choisi à la main (`source: 'manual'`, #19557) ? Absent : non — l'écran
    /// garde alors « Ouvrir les réglages » seul.
    public let acceptsManualSource: Bool
    /// La passerelle accepte-t-elle un partage sans fin entre Sangs (`untilStopped`, #19616) ? Absent : non — la tuile
    /// « Jusqu'à ce que j'arrête » reste verrouillée.
    public let acceptsUntilStopped: Bool
    /// UN SEUL APPAREIL PUBLIE (#18580) : le dernier démarrage AVEC position, renouvelé par chaque « Partager », gardé
    /// par la liste seule. `nil` : passerelle antérieure — l'appareil ne cède alors jamais.
    public let startedAt: String?
    /// D'où vient le point du partage en cours (#20087) : `manual`, un point choisi à la main ; `device`, le relevé d'un
    /// appareil. `nil` : la passerelle ne le dit pas (antérieure à #20116, ou aucun partage) — rien n'est changé ici. Une
    /// source inconnue se lit `manual` : on ne remplace jamais un point par la position réelle sur un doute.
    public let source: SharedLocationPositionSource?
    /// La passerelle accepte-t-elle qu'un démarrage nomme le partage qu'il remplace (`expectedStartedAt`, #20249) ?
    /// Absent ou autre chose qu'un booléen vrai : non — une passerelle d'avant refuserait la clé (`INVALID`).
    public let acceptsExpectedStart: Bool
    /// La passerelle accepte-t-elle `position.arrival` (#24706) ? Absent ou autre chose qu'un booléen vrai : non — une
    /// passerelle d'avant refuserait la clé (`INVALID`), et « Jusqu'à l'arrivée » n'est pas proposé.
    public let acceptsArrival: Bool

    public init(
        recipients: [SharedLocationOwnRecipient],
        shareBattery: Bool? = nil,
        acceptsManualSource: Bool = false,
        acceptsUntilStopped: Bool = false,
        startedAt: String? = nil,
        source: SharedLocationPositionSource? = nil,
        acceptsExpectedStart: Bool = false,
        acceptsArrival: Bool = false
    ) {
        self.acceptsArrival = acceptsArrival
        self.source = source
        self.acceptsExpectedStart = acceptsExpectedStart
        self.recipients = recipients
        self.shareBattery = shareBattery
        self.acceptsManualSource = acceptsManualSource
        self.acceptsUntilStopped = acceptsUntilStopped
        self.startedAt = startedAt
    }

    private enum CodingKeys: String, CodingKey { case recipients, shareBattery, acceptsManualSource, acceptsUntilStopped, startedAt, source, acceptsExpectedStart, acceptsArrival }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        recipients = try c.decode([Lenient].self, forKey: .recipients).compactMap(\.value)
        shareBattery = (try? c.decodeIfPresent(Bool.self, forKey: .shareBattery)) ?? nil
        acceptsManualSource = ((try? c.decodeIfPresent(Bool.self, forKey: .acceptsManualSource)) ?? nil) ?? false
        acceptsUntilStopped = ((try? c.decodeIfPresent(Bool.self, forKey: .acceptsUntilStopped)) ?? nil) ?? false
        startedAt = (try? c.decodeIfPresent(String.self, forKey: .startedAt)) ?? nil
        source = Self.servedSource(in: c)
        acceptsExpectedStart = ((try? c.decodeIfPresent(Bool.self, forKey: .acceptsExpectedStart)) ?? nil) ?? false
        acceptsArrival = ((try? c.decodeIfPresent(Bool.self, forKey: .acceptsArrival)) ?? nil) ?? false
    }

    /// Une clé absente ou nulle ne dit rien ; une clé présente mais illisible (autre chaîne, autre type) dit un point
    /// qu'on ne remplace pas.
    private static func servedSource(in c: KeyedDecodingContainer<CodingKeys>) -> SharedLocationPositionSource? {
        guard c.contains(.source), (try? c.decodeNil(forKey: .source)) == false else { return nil }
        return (try? c.decode(String.self, forKey: .source)).flatMap(SharedLocationPositionSource.init(rawValue:)) ?? .manual
    }

    private struct Lenient: Decodable {
        let value: SharedLocationOwnRecipient?

        init(from decoder: Decoder) throws {
            value = try? SharedLocationOwnRecipient(from: decoder)
        }
    }
}
