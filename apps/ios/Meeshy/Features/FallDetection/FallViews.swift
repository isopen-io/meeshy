import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le glyphe « chute détectée » d'une personne (#18748) — feuille Equatable : elle ne reçoit que l'état servi. Hors
/// épisode, la vue n'existe pas. Sa taille vient de la loi des badges projetée sur l'EMPREINTE de l'avatar qui le
/// porte (`AvatarBadgeLayout`, #22622), ou de son plafond hors d'un avatar (`.legend`) ; sous le seuil de la loi il ne
/// se dessine pas, et reste DIT à VoiceOver.
struct FallStateGlyph: View, Equatable {
    let state: FallState
    let layout: AvatarBadgeLayout

    var body: some View {
        AvatarCornerDisc(layout: layout) {
            Image(systemName: FallDetectionWording.stateIconName)
                .resizable()
                .scaledToFit()
                .foregroundStyle(MeeshyColors.error)
        }
        .accessibilityElement()
        .accessibilityLabel(FallDetectionWording.spoken(state))
    }
}

/// La chute d'une personne, vivante : la valeur du cache tout de suite, puis chacun de ses changements ; un épisode
/// dont `expiresAt` est passé tombe à la minute suivante.
enum FallLiveState {
    /// Hors de tout acteur : `.values` demande hors du fil principal ; un maillon isolé au MainActor y piégerait l'app.
    nonisolated static func stream(
        of userId: String,
        in states: AnyPublisher<[String: FallState], Never>,
        ticks: AnyPublisher<Date, Never>
    ) -> AnyPublisher<FallState?, Never> {
        states.combineLatest(ticks.prepend(Date()))
            .map { @Sendable pair in pair.0[userId].flatMap { $0.isExpired(at: pair.1) ? nil : $0 } }
            .removeDuplicates()
            .eraseToAnyPublisher()
    }

    static func stream(of userId: String) -> AnyPublisher<FallState?, Never> {
        stream(
            of: userId,
            in: FallStateStore.shared.$states.eraseToAnyPublisher(),
            ticks: Timer.publish(every: 60, on: .main, in: .common).autoconnect().eraseToAnyPublisher()
        )
    }
}

/// Le glyphe posé au coin bas, côté fin, de l'EMPREINTE d'un avatar d'en-tête (la batterie tient le haut côté début,
/// l'injoignable le bas côté début, l'inactivité le haut côté fin), au débord que la loi des badges donne : rien hors
/// épisode.
struct AvatarFallOverlay: ViewModifier {
    let userId: String?
    let avatarSize: CGFloat
    /// Ce que le contour de l'avatar peint : le badge se pose au-delà (#20532).
    var outerRadius: CGFloat? = nil

    func body(content: Content) -> some View {
        content.overlay {
            if let userId, !userId.isEmpty {
                FallLiveGlyph(userId: userId, avatarSize: avatarSize)
                    .avatarBadge(in: .bottomTrailing, of: AvatarBadgeLayout(footprint: avatarSize, outerRadius: outerRadius))
                    .allowsHitTesting(false)
            }
        }
    }
}

private struct FallLiveGlyph: View {
    let userId: String
    let avatarSize: CGFloat
    @State private var state: FallState?
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    var body: some View {
        Group {
            if let state {
                FallStateGlyph(state: state, layout: AvatarBadgeLayout(footprint: avatarSize)).equatable()
                    .meeshyPopTransition()
            }
        }
        .task(id: userId) {
            state = nil
            var isFirst = true
            for await next in FallLiveState.stream(of: userId).values {
                guard !isFirst else { state = next; isFirst = false; continue }
                let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                meeshyWithMotion(.morph, reduceMotion: reduce) { state = next }
            }
        }
    }
}

/// Le détail d'une personne (fiche d'une conversation directe, profil) : « Chute détectée à 16:42 », la dernière
/// batterie et l'accès à la dernière position, seulement s'ils sont servis. Feuille Equatable.
struct FallDetailCard: View, Equatable {
    let state: FallState
    let now: Date
    let isDark: Bool

    var body: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.md) {
            FallStateGlyph(state: state, layout: .legend).equatable()
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                Text(FallDetectionWording.headline(state, now: now))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(isDark ? Color.white : Color.primary)
                if let battery = FallDetectionWording.battery(state) {
                    Text(battery)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                if let url = FallDetectionWording.mapsURL(for: state) {
                    Link(destination: url) {
                        Label(FallDetectionWording.lastPosition, systemImage: "map")
                            .font(.footnote.weight(.semibold))
                            .frame(minHeight: MeeshyControlSize.tapTarget, alignment: .leading)
                            .contentShape(Rectangle())
                    }
                    .foregroundStyle(MeeshyColors.error)
                    .accessibilityIdentifier("fall.detail.position")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(MeeshySpacing.md)
        .background(MeeshyColors.error.opacity(MeeshyOpacity.subtle))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("fall.detail")
    }
}

/// Le détail vivant d'une personne : rien hors épisode, le cache tout de suite, puis chaque changement.
struct FallDetailSection: View {
    let userId: String
    @State private var state: FallState?
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Group {
            if let state {
                TimelineView(.periodic(from: .now, by: 60)) { context in
                    FallDetailCard(state: state, now: context.date, isDark: colorScheme == .dark).equatable()
                }
            }
        }
        .task(id: userId) {
            state = nil
            for await next in FallLiveState.stream(of: userId).values {
                state = next
            }
        }
    }
}

/// La bannière de l'ÉMETTEUR, app ouverte pendant un épisode qu'il a rapporté : « Une chute a été détectée — tout va
/// bien ? » et « Je vais bien ». Feuille sans singleton : elle ne reçoit que la réponse à donner. Une réponse qui
/// n'est pas partie se dit, et le bouton se réarme pour réessayer.
struct OwnFallBanner: View {
    let answer: @MainActor () async -> Bool
    @State private var isAnswering = false
    @State private var hasFailed = false
    @Environment(\.colorScheme) private var colorScheme

    /// L'échec s'écrit en ENCRE (#25800) : le rouge vif ne tient pas 4,5:1 sur le verre clair.
    private var failureInk: Color { colorScheme == .dark ? MeeshyColors.error : MeeshyColors.errorInk }
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            announcementLayout {
                Image(systemName: FallDetectionWording.stateIconName)
                    .font(.title2.weight(.bold))
                    .foregroundStyle(MeeshyColors.onMedia)
                    .padding(MeeshySpacing.md)
                    .background(Circle().fill(MeeshyColors.errorInk))
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    Text(FallDetectionWording.ownBannerTitle)
                        .font(.title3.weight(.bold))
                    Text(hasFailed ? FallDetectionWording.imOkFailed : FallDetectionWording.ownBannerSubtitle)
                        .font(.subheadline)
                        .foregroundStyle(hasFailed ? failureInk : MeeshyColors.textSecondary(isDark: colorScheme == .dark))
                        .meeshyMotion(.morph, value: hasFailed)
                        .accessibilityIdentifier("fall.own.subtitle")
                }
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            MeeshyButton(FallDetectionWording.imOk, kind: .accent, size: .s56, width: .fill,
                         tint: MeeshyColors.successInk, isPending: isAnswering, action: respond)
                .disabled(isAnswering)
                .accessibilityIdentifier("fall.own.ok")
        }
        .padding(MeeshySpacing.lg)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xlPlus), tone: .theme)
        .padding(.horizontal, MeeshySpacing.md)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("fall.own.banner")
    }

    /// Aux très grandes tailles, le pictogramme passe au-dessus : les mots gardent toute la largeur.
    private var announcementLayout: AnyLayout {
        typeSize.isAccessibilitySize ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.md))
            : AnyLayout(HStackLayout(alignment: .top, spacing: MeeshySpacing.md))
    }

    private func respond() {
        isAnswering = true
        Task {
            let sent = await answer()
            isAnswering = false
            hasFailed = !sent
            if !sent {
                UIAccessibility.post(notification: .announcement, argument: FallDetectionWording.imOkFailed)
            }
        }
    }
}

/// Pose la bannière de l'émetteur en haut de l'app. Aucun `@ObservedObject` sur le centre (un overlay racine
/// re-rendrait toute l'app à chaque publication) : l'instant de l'épisode arrive en valeur, et la bannière TOMBE
/// d'elle-même à la fin de l'épisode (`episodeTtl`), sans attendre une autre publication.
struct OwnFallBannerOverlay: ViewModifier {
    let episodes: AnyPublisher<Date?, Never>
    let answer: @MainActor () async -> Bool
    @State private var detectedAt: Date?
    @State private var expired = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .top) {
                if let expiresAt = OwnFallEpisode.expiry(of: detectedAt), !expired {
                    OwnFallBanner(answer: answer)
                        .padding(.top, MeeshySpacing.sm)
                        .transition(.move(edge: .top).combined(with: .opacity))
                        .task(id: expiresAt) {
                            do { try await Task.sleep(for: .seconds(max(0, expiresAt.timeIntervalSinceNow))) } catch { return }
                            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { expired = true }
                        }
                }
            }
            .onReceive(episodes) { next in
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    detectedAt = next
                    expired = OwnFallEpisode.expiry(of: next).map { $0 <= Date() } ?? false
                }
            }
    }
}

extension OwnFallBannerOverlay {
    /// Le câblage de production : l'épisode du centre, et sa réponse.
    static let live = OwnFallBannerOverlay(
        episodes: FallDetectionCenter.shared.$ownEpisodeDetectedAt.eraseToAnyPublisher(),
        answer: { await FallDetectionCenter.shared.answerOk() }
    )
}

/// La fin d'un épisode rapporté : `detectedAt + episodeTtl`, `nil` hors épisode.
enum OwnFallEpisode {
    static func expiry(of detectedAt: Date?) -> Date? {
        detectedAt.map { $0.addingTimeInterval(FallDetectionContract.episodeTtl) }
    }
}
