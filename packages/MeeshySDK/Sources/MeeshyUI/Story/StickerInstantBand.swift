import Foundation
import SwiftUI
import UIKit
import CoreLocation
import MeeshySDK

// MARK: - Ce que toucher l'icône d'un champ va chercher (#23188)

/// **L'icône d'un champ récupère la donnée EXACTE** : l'appareil relit l'heure,
/// le moment, la date, la saison, la batterie et son modèle ; le message revient au
/// brouillon de la zone de saisie ; le lieu et la destination de « Distance
/// de » se posent sur la carte ; la température et la météo se lisent à la
/// source météo que l'hôte sert. Sans carte ni source, l'icône reste un repère.
nonisolated public enum StickerInstantFetch: Equatable, Sendable {
    case exact, message, place, destination, weather

    public static func of(_ datum: StickerInstantData, map: Bool, weather: Bool) -> StickerInstantFetch? {
        switch datum {
        case .heure, .moment, .date, .saison, .batterie, .appareil: .exact
        case .texte: .message
        case .lieu: map ? .place : nil
        case .distance: map ? .destination : nil
        case .meteo, .temperature: weather ? .weather : nil
        default: nil
        }
    }

    public static func fetchable(map: Bool, weather: Bool) -> Set<StickerInstantData> {
        Set(StickerInstantData.fields.filter { of($0, map: map, weather: weather) != nil })
    }
}

// MARK: - La batterie

/// La batterie telle que l'appareil la dit : son niveau, négatif quand il est
/// inconnu (le simulateur), et s'il est sur le secteur.
nonisolated public struct StickerBatteryReading: Equatable, Sendable {
    public let level: Float
    public let charging: Bool

    public init(level: Float, charging: Bool) {
        self.level = level
        self.charging = charging
    }

    /// « 42 % », « 42 % ⚡ » sur le secteur ; rien quand le niveau est inconnu.
    public var text: String? {
        guard level >= 0 else { return nil }
        let percent = "\(Int((min(level, 1) * 100).rounded())) %"
        return charging ? percent + " ⚡" : percent
    }
}

extension StickerBatteryReading {
    /// La lecture de l'appareil, la surveillance rendue dans l'état où on l'a trouvée.
    @MainActor
    public static func current() -> StickerBatteryReading {
        let device = UIDevice.current
        let wasMonitoring = device.isBatteryMonitoringEnabled
        device.isBatteryMonitoringEnabled = true
        defer { device.isBatteryMonitoringEnabled = wasMonitoring }
        return StickerBatteryReading(level: device.batteryLevel,
                                     charging: device.batteryState == .charging || device.batteryState == .full)
    }
}

// MARK: - L'état de la bande

/// **L'état de la bande des Instants** : ce que l'auteur a saisi, la batterie
/// lue, et ce que la carte cherche. Une valeur : chaque geste rend une copie.
nonisolated public struct StickerInstantBand: Equatable, Sendable {
    public var typed: StickerInstantValues
    public var battery: StickerBatteryReading?
    /// La carte est ouverte pour la destination de « Distance de », pas pour le lieu.
    public var measuresDistance: Bool

    public init(typed: StickerInstantValues = StickerInstantValues(), battery: StickerBatteryReading? = nil,
                measuresDistance: Bool = false) {
        self.typed = typed
        self.battery = battery
        self.measuresDistance = measuresDistance
    }

    /// Ce que l'appareil sait remplir à `date` : l'heure, la date, la saison de
    /// l'hémisphère du fuseau, la batterie, le modèle, le lieu (son nom, sinon
    /// son adresse), et le message de la zone de saisie.
    @MainActor
    public func device(at date: Date, calendar: Calendar = .current, locale: Locale = .current,
                       place: SharedPlace?, draft: String, model: String?) -> StickerInstantValues {
        let name = place.flatMap { StickerSlotFiller.placeSlots(for: $0)[StickerSlotFiller.placeNameSlot] }
        let device = StickerInstantPrefill.values(at: date, calendar: calendar, locale: locale,
                                                  battery: battery, device: model, place: name)
        let clock = StickerSlotFiller.timeSlots(at: date, timeZone: calendar.timeZone, locale: locale)
        return device.setting(.heure, to: clock[StickerSlotFiller.timeSlot] ?? device.value(.heure))
            .setting(.texte, to: draft)
    }

    /// Ce que l'auteur a saisi. Le message est celui que la famille Texte
    /// tient ; vide, il laisse paraître le brouillon de la zone de saisie.
    public func typedValues(message: String) -> StickerInstantValues {
        typed.setting(.texte, to: message.isEmpty ? nil : message)
    }

    /// La valeur EXACTE d'une donnée de l'appareil remplace la saisie ; une
    /// donnée qu'il ignore rend la place à ce qu'il a lu à l'ouverture.
    public func refreshing(_ datum: StickerInstantData, from exact: StickerInstantValues) -> StickerInstantBand {
        var next = self
        next.typed = typed.setting(datum, to: exact.filled[datum])
        return next
    }

    /// La distance du lieu à la destination posée sur la carte, dans les
    /// unités de l'auteur. Sans point de départ connu, rien ne s'écrit.
    public func measuring(to destination: SharedPlace, from origin: SharedPlace?,
                          locale: Locale = .current) -> StickerInstantBand {
        var next = self
        next.measuresDistance = false
        guard let origin else { return next }
        next.typed = typed.setting(.distance, to: Self.distance(from: origin, to: destination, locale: locale))
        return next
    }

    /// Ce que la source météo a lu : la température dans l'unité de l'auteur,
    /// le temps en mots.
    @MainActor
    public func weathered(_ reading: StickerWeatherReading, locale: Locale = .current) -> StickerInstantBand {
        var next = self
        next.typed = typed.setting(.temperature, to: Self.temperature(reading.celsius, locale: locale))
            .setting(.meteo, to: Self.weatherName(reading.weather))
        return next
    }

    public static func distance(from origin: SharedPlace, to destination: SharedPlace, locale: Locale) -> String {
        let meters = CLLocation(latitude: origin.latitude, longitude: origin.longitude)
            .distance(from: CLLocation(latitude: destination.latitude, longitude: destination.longitude))
        let formatter = MeasurementFormatter()
        formatter.locale = locale
        formatter.unitOptions = .naturalScale
        formatter.unitStyle = .medium
        formatter.numberFormatter.maximumFractionDigits = meters < 10_000 ? 1 : 0
        return formatter.string(from: Measurement(value: meters, unit: UnitLength.meters))
    }

    public static func temperature(_ celsius: Double, locale: Locale) -> String {
        let formatter = MeasurementFormatter()
        formatter.locale = locale
        formatter.unitStyle = .medium
        formatter.numberFormatter.maximumFractionDigits = 0
        return formatter.string(from: Measurement(value: celsius, unit: UnitTemperature.celsius))
    }

    /// Le temps en mots, dans la langue de l'auteur.
    @MainActor
    public static func weatherName(_ weather: StickerWeather) -> String {
        switch weather {
        case .soleil: String(localized: "sticker.instant.weather.soleil", defaultValue: "Soleil", bundle: .module)
        case .eclaircies: String(localized: "sticker.instant.weather.eclaircies", defaultValue: "Éclaircies", bundle: .module)
        case .nuages: String(localized: "sticker.instant.weather.nuages", defaultValue: "Nuageux", bundle: .module)
        case .pluie: String(localized: "sticker.instant.weather.pluie", defaultValue: "Pluie", bundle: .module)
        case .deluge: String(localized: "sticker.instant.weather.deluge", defaultValue: "Déluge", bundle: .module)
        case .orage: String(localized: "sticker.instant.weather.orage", defaultValue: "Orage", bundle: .module)
        case .neige: String(localized: "sticker.instant.weather.neige", defaultValue: "Neige", bundle: .module)
        case .grele: String(localized: "sticker.instant.weather.grele", defaultValue: "Grêle", bundle: .module)
        case .brouillard: String(localized: "sticker.instant.weather.brouillard", defaultValue: "Brouillard", bundle: .module)
        case .vent: String(localized: "sticker.instant.weather.vent", defaultValue: "Vent", bundle: .module)
        case .canicule: String(localized: "sticker.instant.weather.canicule", defaultValue: "Canicule", bundle: .module)
        case .gel: String(localized: "sticker.instant.weather.gel", defaultValue: "Gel", bundle: .module)
        }
    }
}

// MARK: - Ce que la bande écrit dans les gabarits

/// **L'heure et la date que l'auteur a saisies remplacent, dans un gabarit,
/// celles de l'ouverture** ; une heure lisible (« 15:30 », « 9 h 05 »,
/// « 3:30 PM ») déplace aussi les aiguilles du cadran. Un gabarit sans heure
/// ni date ne change pas.
nonisolated public enum StickerInstantTemplateSlots {
    public static func applying(_ typed: StickerInstantValues, to slots: [String: String]) -> [String: String] {
        var next = slots
        if let time = typed.filled[.heure], slots[StickerSlotFiller.timeSlot] != nil {
            next[StickerSlotFiller.timeSlot] = time
            if let clock = clock(time) {
                next[StickerSlotFiller.hourSlot] = twoDigits(clock.hour)
                next[StickerSlotFiller.minuteSlot] = twoDigits(clock.minute)
            }
        }
        if let date = typed.filled[.date], slots[StickerSlotFiller.dateSlot] != nil {
            next[StickerSlotFiller.dateSlot] = date
        }
        return next
    }

    /// L'heure et les minutes d'une heure écrite à la main ; `nil` quand on ne
    /// peut pas les lire sans deviner.
    public static func clock(_ text: String) -> (hour: Int, minute: Int)? {
        let numbers = text.split { !($0.isASCII && $0.isNumber) }.compactMap { Int($0) }
        guard numbers.count >= 2, (0...23).contains(numbers[0]), (0...59).contains(numbers[1]) else { return nil }
        let meridiem = text.lowercased().filter(\.isLetter)
        let hour = meridiem == "pm" && numbers[0] < 12 ? numbers[0] + 12
            : meridiem == "am" && numbers[0] == 12 ? 0 : numbers[0]
        return (hour, numbers[1])
    }

    private static func twoDigits(_ value: Int) -> String {
        value < 10 ? "0\(value)" : "\(value)"
    }
}

// MARK: - La source météo de l'hôte

public struct StickerWeatherKey: EnvironmentKey {
    public static let defaultValue: (any StickerWeatherProviding)? = nil
}

extension EnvironmentValues {
    /// La source météo que l'hôte sert ; sans elle, température et météo restent à taper.
    public var stickerWeather: (any StickerWeatherProviding)? {
        get { self[StickerWeatherKey.self] }
        set { self[StickerWeatherKey.self] = newValue }
    }
}

extension View {
    public func stickerWeatherProvided(_ source: (any StickerWeatherProviding)?) -> some View {
        environment(\.stickerWeather, source)
    }
}
