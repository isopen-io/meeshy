import SwiftUI
import MeeshySDK

/// Le bloc « En direct · Entre Proches » (#19416), fait du kit : l'en-tête K44 (point en direct, pastille K41 du
/// cercle), la tuile du lieu sur sa miniature (K34 + K36 fournie par l'app), la batterie sur sa jauge (K42) et le
/// téléphone. Hors ligne, il devient « Dernières infos · il y a 3 h », en tuiles périmées (pointillé, sans teinte) :
/// l'en-tête date le relevé une fois, les tuiles ne le répètent pas (#24049) et VoiceOver garde leurs phrases.
public struct ProfileLiveBoardView<Map: View>: View {
    private let board: ProfileLiveBoard
    private let now: Date
    private let tint: Color
    private let map: Map?
    private let onOpenMap: (() -> Void)?

    public init(board: ProfileLiveBoard, now: Date, tint: Color, map: Map?, onOpenMap: (() -> Void)?) {
        self.board = board
        self.now = now
        self.tint = tint
        self.map = map
        self.onOpenMap = onOpenMap
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshySectionHeader(title: board.isStale ? ProfileVitrineCopy.staleTitle : ProfileVitrineCopy.liveTitle,
                                isLive: !board.isStale, lead: { EmptyView() }, accessory: { circleBadge })
            if let place = board.place { placeTile(place) }
            ProfileDeviceTiles(board: board, now: now, writesStaleNote: false)
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("profile.vitrine.live")
    }

    @ViewBuilder
    private var circleBadge: some View {
        if let age = board.staleAge {
            MeeshyBadge(.time(ProfileVitrineCopy.ago(age, now: now)), leading: .systemImage("clock"), size: .s28)
        } else {
            MeeshyBadge(.label(ProfileVitrineCopy.betweenClose), leading: .systemImage(AvatarCircleBadge.glyph(.close)), kind: .accent,
                        tint: CircleLevelPaint.of(.close)?.tint ?? tint, size: .s28)
        }
    }

    // MARK: Le lieu

    private func placeTile(_ place: ProfileLiveBoard.Place) -> some View {
        let words = ProfileLiveTileWords.place(name: place.name, liveDetail: place.detail,
                                               staleAgo: board.staleAge.map { ProfileVitrineCopy.ago($0, now: now) })
        return MeeshyStatusTile(
            title: words.title,
            systemImage: MeeshySymbol.pin,
            value: place.name,
            detail: words.detail,
            kind: .accent,
            tint: tint,
            isStale: board.isStale,
            label: words.spoken,
            hint: onOpenMap == nil ? nil : ProfileVitrineCopy.openMapHint,
            onPress: onOpenMap,
            hasMedia: map != nil,
            media: { map },
            footer: { EmptyView() }
        )
        .accessibilityIdentifier("profile.vitrine.live.place")
    }
}

/// La batterie sur sa jauge (K42) et le téléphone joignable ou injoignable (K34), côte à côte — en colonne aux grandes
/// tailles de texte. Le bloc « En direct » de la Vitrine et « Son téléphone » de la face Actions (#19433) posent les
/// MÊMES tuiles : un même état se lit pareil sur les deux faces. « Peut avoir changé » ne s'écrit que là où aucun
/// en-tête ne date le relevé (`writesStaleNote`) ; VoiceOver le dit toujours.
public struct ProfileDeviceTiles: View {
    private let board: ProfileLiveBoard
    private let now: Date
    private let writesStaleNote: Bool

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    public init(board: ProfileLiveBoard, now: Date, writesStaleNote: Bool = true) {
        self.board = board
        self.now = now
        self.writesStaleNote = writesStaleNote
    }

    public var body: some View {
        if board.battery != nil || board.phone != nil || board.mood != nil {
            let layout = dynamicTypeSize.isAccessibilitySize
                ? AnyLayout(VStackLayout(spacing: MeeshySpacing.smPlus))
                : AnyLayout(HStackLayout(alignment: .top, spacing: MeeshySpacing.smPlus))
            layout {
                if let battery = board.battery { batteryTile(battery) }
                if let phone = board.phone { phoneTile(phone) }
                if let mood = board.mood { moodTile(mood) }
            }
        }
    }

    private func batteryTile(_ battery: ProfileLiveBoard.Battery) -> some View {
        let value = ProfileVitrineCopy.percent(battery.level)
        let words = ProfileLiveTileWords.device(title: ProfileVitrineCopy.battery, value: value,
                                                liveDetail: battery.isCharging ? ProfileVitrineCopy.charging : nil,
                                                isStale: board.isStale, writesStaleNote: writesStaleNote)
        return MeeshyStatusTile(
            title: ProfileVitrineCopy.battery,
            systemImage: battery.isCharging ? "battery.100.bolt" : Self.batteryGlyph(battery.level),
            value: value,
            detail: words.detail,
            kind: Self.batteryKind(battery.level),
            isStale: board.isStale,
            label: words.spoken
        ) {
            MeeshyMeter(value: Double(battery.level), total: 100, label: ProfileVitrineCopy.battery, spokenValue: value,
                        kind: Self.meterKind(battery.level), size: .s8, isStale: board.isStale)
        }
        .accessibilityIdentifier("profile.vitrine.live.battery")
    }

    private func phoneTile(_ phone: ProfileLiveBoard.Phone) -> some View {
        let tile: MeeshyStatusTile<EmptyView, EmptyView>
        switch phone {
        case .reachable:
            tile = MeeshyStatusTile(title: ProfileVitrineCopy.phone, systemImage: "antenna.radiowaves.left.and.right",
                                    value: ProfileVitrineCopy.reachable, detail: ProfileVitrineCopy.networkAvailable,
                                    kind: .ok, isStale: board.isStale, footer: { EmptyView() })
        case .unreachable(let since):
            tile = MeeshyStatusTile(title: ProfileVitrineCopy.phone, systemImage: "antenna.radiowaves.left.and.right.slash",
                                    value: ProfileVitrineCopy.unreachable,
                                    detail: ProfileVitrineCopy.ago(now.timeIntervalSince(since), now: now),
                                    kind: .warn, isStale: board.isStale, footer: { EmptyView() })
        }
        return tile.accessibilityIdentifier("profile.vitrine.live.phone")
    }

    /// L'humeur telle qu'elle était au dernier relevé : hors ligne seulement, elle « peut avoir changé ».
    private func moodTile(_ mood: String) -> some View {
        let words = ProfileLiveTileWords.device(title: ProfileVitrineCopy.mood, value: mood, liveDetail: nil,
                                                isStale: true, writesStaleNote: writesStaleNote)
        return MeeshyStatusTile(title: ProfileVitrineCopy.mood, systemImage: "face.smiling", value: mood,
                                detail: words.detail, kind: .accent, isStale: board.isStale, label: words.spoken,
                                footer: { EmptyView() })
            .accessibilityIdentifier("profile.vitrine.live.mood")
    }

    static func batteryKind(_ level: Int) -> MeeshyStatusTileKind {
        level <= 10 ? .err : (level <= 20 ? .warn : .ok)
    }

    static func meterKind(_ level: Int) -> MeeshyMeterKind {
        level <= 10 ? .err : (level <= 20 ? .warn : .ok)
    }

    static func batteryGlyph(_ level: Int) -> String {
        switch level {
        case ..<13: return "battery.0"
        case ..<38: return "battery.25"
        case ..<63: return "battery.50"
        case ..<88: return "battery.75"
        default: return "battery.100"
        }
    }
}

/// Ce qu'une tuile du bloc « En direct » écrit et ce que VoiceOver en dit (#24049). Périmée, la tuile n'écrit ni
/// « Dernière position connue », ni « relevé il y a 3 h », ni « Peut avoir changé » sous un en-tête qui date déjà le
/// relevé : la phrase entière reste dite.
struct ProfileLiveTileWords: Equatable {
    let title: String
    let detail: String?
    /// `nil` : la tuile se dit telle qu'elle s'écrit.
    let spoken: String?

    /// La tuile du lieu. `staleAgo` : l'âge du relevé (« il y a 3 h ») quand le bloc est périmé.
    static func place(name: String, liveDetail: String?, staleAgo: String?) -> ProfileLiveTileWords {
        guard let staleAgo else {
            return ProfileLiveTileWords(title: ProfileVitrineCopy.position, detail: liveDetail, spoken: nil)
        }
        let spoken = [ProfileVitrineCopy.lastPosition, name, ProfileVitrineCopy.measured(staleAgo)].joined(separator: ", ")
        return ProfileLiveTileWords(title: ProfileVitrineCopy.position, detail: nil, spoken: spoken)
    }

    /// La batterie ou l'humeur. `writesStaleNote` : aucun en-tête ne date le relevé, la tuile l'écrit elle-même.
    static func device(title: String, value: String, liveDetail: String?, isStale: Bool,
                       writesStaleNote: Bool) -> ProfileLiveTileWords {
        guard isStale else { return ProfileLiveTileWords(title: title, detail: liveDetail, spoken: nil) }
        let note = ProfileVitrineCopy.mayHaveChanged
        guard !writesStaleNote else { return ProfileLiveTileWords(title: title, detail: note, spoken: nil) }
        return ProfileLiveTileWords(title: title, detail: nil, spoken: [title, value, note].joined(separator: ", "))
    }
}
