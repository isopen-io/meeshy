import Foundation

/// Le JSON CANONIQUE d'un signal de position en direct, octet pour octet celui de `e2eeCanonicalJson` (TS) : clés
/// triées à chaque niveau, aucune clé absente écrite, aucun espace, `/` non échappé, et les nombres écrits comme
/// `Number.prototype.toString` de JavaScript.
///
/// Écrit à la main plutôt que par `JSONEncoder` : celui-ci écrit `1e-07` là où JavaScript écrit `1e-7` (une latitude
/// quantifiée à 1e-7 degré), et sa sortie pour un `Double` a changé entre les versions de Foundation (iOS 16 passe
/// encore par `JSONSerialization`). Un point quantifié doit remplir le palier de 512 octets comme sur le web et
/// Android : la sortie ne dépend donc d'aucune bibliothèque.
enum E2EELiveLocationJSON {

    /// La valeur JSON d'un champ, déjà écrite.
    private enum Token {
        case string(String)
        case integer(Int64)
        case number(Double)
        case bool(Bool)
        case object([(String, Token)])
    }

    static func canonical(_ signal: E2EELiveLocationSignal) -> Data {
        Data(write(.object(fields(of: signal))).utf8)
    }

    private static func fields(of signal: E2EELiveLocationSignal) -> [(String, Token)] {
        let header = signal.header
        let common: [(String, Token)] = [
            ("s", .integer(Int64(E2EESignal.currentVersion))),
            ("kind", .string(signal.kind)),
            ("conversationId", .string(header.conversationId)),
            ("sentAt", .integer(header.sentAt)),
            ("authorUserId", .string(header.authorUserId)),
            ("authorDeviceId", .integer(Int64(header.authorDeviceId))),
            ("shareId", .string(signal.shareId)),
        ]
        switch signal {
        case .point(let point): return common + pointFields(point)
        case .stop: return common
        case .key(let key): return common + keyFields(key)
        }
    }

    private static func windowFields(_ window: E2EELiveLocationWindow) -> [(String, Token)] {
        [("startedAt", .integer(window.startedAt)), ("expiresAt", .integer(window.expiresAt))]
    }

    private static func pointFields(_ point: E2EELiveLocationPoint) -> [(String, Token)] {
        let measures: [(String, Double?)] = [
            ("accuracy", point.accuracy), ("altitude", point.altitude), ("speed", point.speed), ("heading", point.heading),
        ]
        let position: [(String, Token)] = [
            ("seq", .integer(point.seq)), ("latitude", .number(point.latitude)), ("longitude", .number(point.longitude)),
        ]
        let present: [(String, Token)] = measures.compactMap { entry in entry.1.map { (entry.0, Token.number($0)) } }
        let device: [(String, Token)] = point.device.map { [("device", Token.object(deviceFields($0)))] } ?? []
        return windowFields(point.window) + position + present + device
    }

    private static func deviceFields(_ device: E2EELiveLocationDevice) -> [(String, Token)] {
        let battery: [(String, Token)] = device.battery.map { [("battery", Token.integer(Int64($0)))] } ?? []
        let charging: [(String, Token)] = device.charging.map { [("charging", Token.bool($0))] } ?? []
        let network: [(String, Token)] = device.network.map { [("network", Token.string($0.rawValue))] } ?? []
        return battery + charging + network
    }

    private static func keyFields(_ key: E2EELiveLocationKey) -> [(String, Token)] {
        windowFields(key.window) + [
            ("distributionId", .string(key.distributionId)),
            ("epoch", .integer(Int64(key.epoch))),
            ("distribution", .string(key.distribution)),
        ]
    }

    private static func write(_ token: Token) -> String {
        switch token {
        case .string(let value): return quoted(value)
        case .integer(let value): return String(value)
        case .number(let value): return E2EEJavaScriptNumber.format(value)
        case .bool(let value): return value ? "true" : "false"
        case .object(let entries):
            let sorted = entries.sorted { lhs, rhs in Array(lhs.0.utf8).lexicographicallyPrecedes(Array(rhs.0.utf8)) }
            return "{" + sorted.map { quoted($0.0) + ":" + write($0.1) }.joined(separator: ",") + "}"
        }
    }

    /// Les échappements de `JSON.stringify` pour une chaîne bien formée (ceux de `JSONEncoder` et de
    /// kotlinx.serialization) : `\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`, `\u00xx` minuscule pour les autres
    /// contrôles, le reste brut en UTF-8 (une chaîne Swift n'a jamais de demi-paire).
    static func quoted(_ value: String) -> String {
        var out = "\""
        for scalar in value.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\u{08}": out += "\\b"
            case "\u{0C}": out += "\\f"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            case _ where scalar.value < 0x20:
                let hex = String(scalar.value, radix: 16)
                out += "\\u" + String(repeating: "0", count: 4 - hex.count) + hex
            default: out.unicodeScalars.append(scalar)
            }
        }
        return out + "\""
    }
}

/// `Number.prototype.toString()` de JavaScript pour un `Double` FINI (ECMA-262, Number::toString) : les chiffres
/// significatifs les plus courts qui relisent le même double, en notation positionnelle tant que l'exposant décimal
/// est dans (-6, 21], en notation exponentielle `1e-7`, `1.5e+21` au-delà ; `-0` s'écrit `0`.
///
/// Les chiffres viennent de `Double.description` : la bibliothèque standard rend, comme V8, la plus courte écriture
/// qui relit le même double et, entre plusieurs, la plus proche. Seule la MISE EN FORME diffère (`35.0`, `1e-07`) et
/// se refait ici.
enum E2EEJavaScriptNumber {
    static func format(_ value: Double) -> String {
        guard !value.isNaN else { return "NaN" }
        guard value.isFinite || value < 0 else { return "Infinity" }
        guard value != 0 else { return "0" }
        guard value > 0 else { return "-" + format(-value) }
        let (digits, exponent) = decimal(value.description)
        return layout(digits: digits, point: exponent)
    }

    /// Les chiffres significatifs (sans zéro de tête ni de queue) et la position `n` du point décimal :
    /// la valeur est `0.d1d2…dk × 10^n`.
    private static func decimal(_ description: String) -> (digits: [Character], point: Int) {
        let parts = description.split(separator: "e", maxSplits: 1)
        let mantissa = parts.first.map(String.init) ?? ""
        let exponent = parts.count > 1 ? Int(parts[1]) ?? 0 : 0
        let halves = mantissa.split(separator: ".", maxSplits: 1, omittingEmptySubsequences: false)
        let integral: [Character] = halves.first.map { Array($0) } ?? []
        let fraction: [Character] = halves.count > 1 ? Array(halves[1]) : []
        let all = integral + fraction
        let leading = all.prefix(while: { $0 == "0" }).count
        let significant = Array(all.dropFirst(leading))
        let trailing = significant.reversed().prefix(while: { $0 == "0" }).count
        return (Array(significant.dropLast(trailing)), integral.count + exponent - leading)
    }

    private static func layout(digits: [Character], point n: Int) -> String {
        let k = digits.count
        let text = String(digits)
        if k <= n, n <= 21 { return text + String(repeating: "0", count: n - k) }
        if 0 < n, n <= 21 { return String(digits[..<n]) + "." + String(digits[n...]) }
        if -6 < n, n <= 0 { return "0." + String(repeating: "0", count: -n) + text }
        let exponent = n - 1
        let sign = exponent < 0 ? "-" : "+"
        let mantissa = k == 1 ? text : String(digits[0]) + "." + String(digits[1...])
        return mantissa + "e" + sign + String(abs(exponent))
    }
}

/// La lecture STRUCTURELLE d'un clair de position en direct : les types, jamais le contrat. Un champ requis absent
/// ou d'un autre type rend `nil` ; une clé à `null` se lit absente ; une clé étrangère n'est pas recopiée ; l'état du
/// téléphone se lit champ par champ, un champ hors contrat tombant SEUL. Le contrat se juge après, sur le modèle.
enum E2EELiveLocationWire {
    static func signal(from plaintext: Data) -> E2EELiveLocationSignal? {
        guard let wire = try? JSONDecoder().decode(Fields.self, from: plaintext) else { return nil }
        return wire.signal
    }

    private struct Fields: Decodable {
        let kind: String
        let conversationId: String
        let sentAt: Int64
        let authorUserId: String?
        let authorDeviceId: UInt32?
        let shareId: String?
        let seq: Int64?
        let startedAt: Int64?
        let expiresAt: Int64?
        let latitude: Double?
        let longitude: Double?
        let accuracy: Double?
        let altitude: Double?
        let speed: Double?
        let heading: Double?
        let device: Device?
        let distributionId: String?
        let epoch: UInt32?
        let distribution: String?

        private enum CodingKeys: String, CodingKey {
            case kind, conversationId, sentAt, authorUserId, authorDeviceId, shareId, seq, startedAt, expiresAt
            case latitude, longitude, accuracy, altitude, speed, heading, device, distributionId, epoch, distribution
        }

        /// Seuls les champs du GENRE annoncé se lisent : un champ d'un autre genre est une clé étrangère, que le
        /// contrat ne recopie pas — un arrêt qui porte un `seq` mal typé reste un arrêt, comme en TypeScript.
        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            kind = try c.decode(String.self, forKey: .kind)
            conversationId = try c.decode(String.self, forKey: .conversationId)
            sentAt = try c.decode(Int64.self, forKey: .sentAt)
            authorUserId = try c.decodeIfPresent(String.self, forKey: .authorUserId)
            authorDeviceId = try c.decodeIfPresent(UInt32.self, forKey: .authorDeviceId)
            shareId = try c.decodeIfPresent(String.self, forKey: .shareId)
            let isPoint = kind == E2EELiveLocationContract.pointKind
            let isKey = kind == E2EELiveLocationContract.keyKind
            let windowed = isPoint || isKey
            func read<T: Decodable>(_ type: T.Type, _ key: CodingKeys, if owned: Bool) throws -> T? {
                guard owned else { return nil }
                return try c.decodeIfPresent(type, forKey: key)
            }
            seq = try read(Int64.self, .seq, if: isPoint)
            startedAt = try read(Int64.self, .startedAt, if: windowed)
            expiresAt = try read(Int64.self, .expiresAt, if: windowed)
            latitude = try read(Double.self, .latitude, if: isPoint)
            longitude = try read(Double.self, .longitude, if: isPoint)
            accuracy = try read(Double.self, .accuracy, if: isPoint)
            altitude = try read(Double.self, .altitude, if: isPoint)
            speed = try read(Double.self, .speed, if: isPoint)
            heading = try read(Double.self, .heading, if: isPoint)
            device = try? read(Device.self, .device, if: isPoint)
            distributionId = try read(String.self, .distributionId, if: isKey)
            epoch = try read(UInt32.self, .epoch, if: isKey)
            distribution = try read(String.self, .distribution, if: isKey)
        }

        var signal: E2EELiveLocationSignal? {
            guard let authorUserId, let authorDeviceId, let shareId else { return nil }
            let header = E2EELiveLocationHeader(
                conversationId: conversationId, sentAt: sentAt, authorUserId: authorUserId, authorDeviceId: authorDeviceId
            )
            switch kind {
            case E2EELiveLocationContract.pointKind: return point(header, shareId).map(E2EELiveLocationSignal.point)
            case E2EELiveLocationContract.stopKind: return .stop(E2EELiveLocationStop(header: header, shareId: shareId))
            case E2EELiveLocationContract.keyKind: return key(header, shareId).map(E2EELiveLocationSignal.key)
            default: return nil
            }
        }

        private var window: E2EELiveLocationWindow? {
            guard let startedAt, let expiresAt else { return nil }
            return E2EELiveLocationWindow(startedAt: startedAt, expiresAt: expiresAt)
        }

        private func point(_ header: E2EELiveLocationHeader, _ shareId: String) -> E2EELiveLocationPoint? {
            guard let seq, let window, let latitude, let longitude else { return nil }
            return E2EELiveLocationPoint(
                header: header, shareId: shareId, seq: seq, window: window, latitude: latitude, longitude: longitude,
                accuracy: accuracy, altitude: altitude, speed: speed, heading: heading, device: device?.readable
            )
        }

        private func key(_ header: E2EELiveLocationHeader, _ shareId: String) -> E2EELiveLocationKey? {
            guard let distributionId, let epoch, let distribution, let window else { return nil }
            return E2EELiveLocationKey(
                header: header, shareId: shareId, distributionId: distributionId, epoch: epoch,
                distribution: distribution, window: window
            )
        }
    }

    /// Chaque champ se lit seul : un réseau d'une version ultérieure, une batterie au pourcent tombent sans emporter
    /// la position.
    private struct Device: Decodable {
        let battery: Int?
        let charging: Bool?
        let network: String?

        private enum CodingKeys: String, CodingKey {
            case battery, charging, network
        }

        init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            battery = try? c.decodeIfPresent(Int.self, forKey: .battery)
            charging = try? c.decodeIfPresent(Bool.self, forKey: .charging)
            network = try? c.decodeIfPresent(String.self, forKey: .network)
        }

        var readable: E2EELiveLocationDevice {
            E2EELiveLocationDevice(
                battery: battery.flatMap { E2EELiveLocationDevice.isBattery($0) ? $0 : nil },
                charging: charging,
                network: network.flatMap(E2EELiveLocationNetwork.init(rawValue:))
            )
        }
    }
}
