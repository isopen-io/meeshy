import Foundation
import CoreLocation

// MARK: - Location Coordinate

public struct MeeshyLocationCoordinate: Codable, Equatable {
    public let latitude: Double
    public let longitude: Double
    public let altitude: Double?
    public let accuracy: Double?

    public init(latitude: Double, longitude: Double, altitude: Double? = nil, accuracy: Double? = nil) {
        self.latitude = latitude; self.longitude = longitude
        self.altitude = altitude; self.accuracy = accuracy
    }

    public var clLocationCoordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}

// MARK: - Live Location Sharing

public enum LiveLocationDuration: Int, CaseIterable, Identifiable {
    case fifteenMinutes = 15
    case thirtyMinutes = 30
    case oneHour = 60
    case twoHours = 120
    case eightHours = 480

    public var id: Int { rawValue }

    public var displayText: String {
        switch self {
        case .fifteenMinutes: return "15 min"
        case .thirtyMinutes: return "30 min"
        case .oneHour: return "1 heure"
        case .twoHours: return "2 heures"
        case .eightHours: return "8 heures"
        }
    }
}

public struct LiveLocationStartPayload: Encodable {
    public let conversationId: String
    public let latitude: Double
    public let longitude: Double
    public let durationMinutes: Int
    /// #23812 — l'état du téléphone, absent du fil quand il est `nil`.
    public let device: LiveDeviceState?

    public init(conversationId: String, latitude: Double, longitude: Double, durationMinutes: Int,
                device: LiveDeviceState? = nil) {
        self.conversationId = conversationId
        self.latitude = latitude; self.longitude = longitude
        self.durationMinutes = durationMinutes
        self.device = device
    }
}

public struct LiveLocationStartedEvent: Decodable, Sendable {
    public let conversationId: String
    public let userId: String
    public let username: String
    public let latitude: Double
    public let longitude: Double
    public let durationMinutes: Int
    public let expiresAt: Date?
    public let startedAt: Date?
    /// #23812 — le dernier état du téléphone de l'expéditeur, s'il en publie un.
    public var device: LiveDeviceState?
}

public struct LiveLocationUpdatePayload: Encodable {
    public let conversationId: String
    public let latitude: Double
    public let longitude: Double
    public let altitude: Double?
    public let accuracy: Double?
    public let speed: Double?
    public let heading: Double?
    public let device: LiveDeviceState?

    public init(conversationId: String, latitude: Double, longitude: Double,
                altitude: Double? = nil, accuracy: Double? = nil,
                speed: Double? = nil, heading: Double? = nil,
                device: LiveDeviceState? = nil) {
        self.conversationId = conversationId
        self.latitude = latitude; self.longitude = longitude
        self.altitude = altitude; self.accuracy = accuracy
        self.speed = speed; self.heading = heading
        self.device = device
    }
}

public struct LiveLocationUpdatedEvent: Decodable, Sendable {
    public let conversationId: String
    public let userId: String
    public let latitude: Double
    public let longitude: Double
    public let altitude: Double?
    public let accuracy: Double?
    public let speed: Double?
    public let heading: Double?
    public let timestamp: Date?
    /// #23812 — le serveur sert le DERNIER état connu, même quand cette mise à jour n'en portait pas.
    public var device: LiveDeviceState?
}

public struct LiveLocationStoppedEvent: Decodable, Sendable {
    public let conversationId: String
    public let userId: String
    public let stoppedAt: Date?
}

// MARK: - Active Live Location Session

public struct ActiveLiveLocation: Identifiable {
    public let id: String
    public let userId: String
    public let username: String
    public var latitude: Double
    public var longitude: Double
    public var speed: Double?
    public var heading: Double?
    public let expiresAt: Date
    public let startedAt: Date
    public var lastUpdated: Date
    /// #23812 — l'état du téléphone du partageur, tel que le serveur l'a servi en dernier.
    public var device: LiveDeviceState?

    public init(userId: String, username: String, latitude: Double, longitude: Double,
                speed: Double? = nil, heading: Double? = nil,
                expiresAt: Date, startedAt: Date, lastUpdated: Date = Date(),
                device: LiveDeviceState? = nil) {
        self.id = userId
        self.userId = userId; self.username = username
        self.latitude = latitude; self.longitude = longitude
        self.speed = speed; self.heading = heading
        self.expiresAt = expiresAt; self.startedAt = startedAt
        self.lastUpdated = lastUpdated
        self.device = device
    }

    public var isExpired: Bool {
        Date() >= expiresAt
    }

    public var remainingTime: TimeInterval {
        max(0, expiresAt.timeIntervalSince(Date()))
    }

    public var coordinate: CLLocationCoordinate2D {
        CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
    }
}
