import SwiftUI
import Combine
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - L'invitation à immortaliser, à l'écran (#20818, tranche 4 iOS de #20643)
//
// Miroir de `GamePhotoAlertHost` (`apps/web/src/components/game-photo-alert-host.tsx`, #10174). Le modèle
// (`GamePhotoInvitations`, #20775) tient la file, la mémoire et l'accusé ; ce fichier le NOURRIT de chaque lecture du
// jeu et montre ce qui attend :
//
//  - une BANNIÈRE non modale, dans la pile du haut que les deux racines partagent (`CallPresentationLayer`) : elle
//    s'annonce poliment à VoiceOver, ne prend pas le focus et s'efface seule après huit secondes ; la toucher ouvre
//    la feuille ;
//  - la FEUILLE : Mee, l'étape ANNONCÉE, la phrase de reprise si l'étape PROPOSÉE diffère, l'aperçu de la carte, puis
//    « Immortaliser » (le déroulé `GamePhotoFlowView`), « Plus tard » et « Ne plus me proposer », qui OUVRE le réglage
//    et n'agit jamais en silence.
//
// AU BON MOMENT seulement (`GamePhotoInvitationGate`) : sur un écran principal, ni en appel, ni au composer, ni en
// story, ni sur Progression, ni pendant l'onboarding ou une célébration. L'étape attend dans la file. « Jeu masqué » et
// « Célébrations » coupées ne montrent rien et ne lisent rien.

/// QUAND l'invitation se lit et QUAND elle paraît — la loi de `photoAlertContextFree` du web.
nonisolated enum GamePhotoInvitationGate {

    /// La bannière s'efface seule : l'étape reste dans la file et au carnet (`PHOTO_ALERT_BANNER_MS`).
    static let bannerSeconds: Double = 8

    /// Ce que l'écran fait en ce moment.
    struct Context: Equatable, Sendable {
        /// Un écran principal : ni un fil, ni Progression, ni une page du jeu, ni le lecteur de réels.
        var hosted: Bool
        var callLive: Bool
        /// Le composer ou une story occupe l'écran.
        var composerOrStoryOpen: Bool
        var onboarding: Bool
        /// Une célébration du jeu occupe l'écran (`GameMomentPresence`).
        var momentOnScreen: Bool
    }

    /// Le jeu se lit pour l'invitation : un compte connecté, ni « Jeu masqué » ni « Célébrations » coupées.
    static func reads(userId: String?, offersPhotos: Bool) -> Bool {
        guard let userId, !userId.isEmpty else { return false }
        return offersPhotos
    }

    /// L'invitation peut paraître maintenant. Sinon elle attend, sans rien perdre.
    static func isFree(_ context: Context) -> Bool {
        context.hosted && !context.callLive && !context.composerOrStoryOpen && !context.onboarding
            && !context.momentOnScreen
    }

    /// Ce qui est à l'écran pour le compte connecté ; l'invitation d'un autre compte ne paraît jamais.
    static func shown(_ invitation: PendingPhotoInvitation?, userId: String?, reads: Bool,
                      context: Context) -> PendingPhotoInvitation? {
        guard reads, isFree(context), let invitation, invitation.userId == userId else { return nil }
        return invitation
    }
}

/// Les mots de l'invitation, dans le catalogue de l'app (clés du web : `game.photo.alert.*`).
nonisolated enum GamePhotoInvitationCopy {

    static var open: String { String(localized: "game.photo.alert.open", defaultValue: "Voir", bundle: .main) }
    static var start: String { String(localized: "game.photo.alert.start", defaultValue: "Immortaliser", bundle: .main) }
    static var later: String { String(localized: "game.photo.later", defaultValue: "Plus tard", bundle: .main) }
    static var never: String {
        String(localized: "game.photo.alert.never", defaultValue: "Ne plus me proposer", bundle: .main)
    }

    /// « Ta Chronique reprend à … » — seulement quand l'étape proposée n'est pas celle qu'on annonce.
    static func resume(_ invitation: PendingPhotoInvitation) -> String? {
        guard invitation.propose.id != invitation.announce.id else { return nil }
        let title = invitation.propose.title
        return String(localized: "game.photo.alert.resume",
                      defaultValue: "Ta Chronique reprend à \(title) : on l’immortalise ?", bundle: .main)
    }

    /// Ce que VoiceOver dit de la bannière et de la feuille.
    static func accessibility(_ moment: PhotoMoment) -> String {
        let kicker = moment.kicker
        let title = moment.title
        return String(localized: "game.photo.alert.a11y",
                      defaultValue: "\(kicker) : \(title). Immortaliser ce moment avec Mee et Meo ?", bundle: .main)
    }
}

// MARK: - La lecture du jeu

/// Nourrit la file de chaque lecture du jeu : le CACHE au réveil, puis chaque écriture du cache
/// (`engagementSnapshotPersisted`, posté par la bannière du joueur et Progression) et chaque retour au premier plan.
/// Aucune requête ne part pour l'invitation.
@MainActor
final class GamePhotoInvitationFeed: ObservableObject {
    nonisolated deinit {}

    private let invitations: GamePhotoInvitations
    private let source: @MainActor (String) -> PlayerBannerSourcing
    private var userId: String?
    private var subscriptions = Set<AnyCancellable>()
    private var pendingRead: Task<Void, Never>?

    init(invitations: GamePhotoInvitations = .shared,
         source: @escaping @MainActor (String) -> PlayerBannerSourcing = { EngagementPlayerBannerSource(userId: $0) }) {
        self.invitations = invitations
        self.source = source
    }

    /// `userId` à `nil` : rien ne se lit, et l'invitation tenue se retire.
    func activate(userId: String?) async {
        self.userId = userId
        invitations.forget(otherThan: userId)
        guard userId != nil else {
            pendingRead?.cancel()
            return
        }
        subscribeOnce()
        await read()
    }

    func read() async {
        guard let userId, let game = await source(userId).cached(), userId == self.userId else { return }
        await invitations.observe(userId: userId, game: game)
    }

    private func subscribeOnce() {
        guard subscriptions.isEmpty else { return }
        NotificationCenter.default.publisher(for: .engagementSnapshotPersisted)
            .merge(with: NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification))
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.scheduleRead() }
            .store(in: &subscriptions)
    }

    private func scheduleRead() {
        pendingRead?.cancel()
        pendingRead = Task { [weak self] in await self?.read() }
    }
}

// MARK: - L'emplacement

/// La bannière et sa feuille, posées dans la pile du haut de `CallPresentationLayer`, sous la bannière du joueur.
@MainActor
struct GamePhotoInvitationSlot: View {
    /// Un écran principal (`PlayerBannerPlacement`), ni Progression, ni un fil, ni une visionneuse.
    let hosted: Bool
    let callLive: Bool
    /// Une story occupe l'écran.
    let storyOpen: Bool
    /// L'ouverture du composer de story, lue par VALEUR (`StoryViewModel.$showStoryComposer`) : le modèle entier
    /// n'est jamais observé ici.
    let composerOpening: AnyPublisher<Bool, Never>
    /// « Ne plus me proposer » : le réglage des invitations, dans les réglages du jeu.
    let onOpenSettings: () -> Void

    @StateObject private var feed: GamePhotoInvitationFeed
    @ObservedObject private var invitations: GamePhotoInvitations
    @ObservedObject private var prefs: GameDevicePrefsStore
    @ObservedObject private var onboarding: OnboardingPresenceSignal
    @ObservedObject private var moment: GameMomentPresence
    @State private var sheet: PendingPhotoInvitation?
    @State private var faded: String?
    @State private var photo: GamePhotoSession?
    @State private var composerOpen = false

    init(hosted: Bool, callLive: Bool, storyOpen: Bool, composerOpening: AnyPublisher<Bool, Never>,
         onOpenSettings: @escaping () -> Void,
         invitations: GamePhotoInvitations = .shared, prefs: GameDevicePrefsStore = GameDevicePrefsStore.current(),
         onboarding: OnboardingPresenceSignal = .shared, moment: GameMomentPresence = .shared) {
        self.hosted = hosted
        self.callLive = callLive
        self.storyOpen = storyOpen
        self.composerOpening = composerOpening
        self.onOpenSettings = onOpenSettings
        self._feed = StateObject(wrappedValue: GamePhotoInvitationFeed(invitations: invitations))
        self._invitations = ObservedObject(wrappedValue: invitations)
        self._prefs = ObservedObject(wrappedValue: prefs)
        self._onboarding = ObservedObject(wrappedValue: onboarding)
        self._moment = ObservedObject(wrappedValue: moment)
    }

    private var context: GamePhotoInvitationGate.Context {
        GamePhotoInvitationGate.Context(hosted: hosted, callLive: callLive, composerOrStoryOpen: storyOpen || composerOpen,
                                        onboarding: onboarding.isPresented, momentOnScreen: moment.isPresented)
    }

    private var userId: String? { AuthManager.shared.currentUser?.id }
    private var reads: Bool { GamePhotoInvitationGate.reads(userId: userId, offersPhotos: prefs.prefs.offersPhotos) }

    private var shown: PendingPhotoInvitation? {
        guard photo == nil else { return nil }
        return GamePhotoInvitationGate.shown(invitations.pending, userId: userId, reads: reads, context: context)
    }

    private var banner: PendingPhotoInvitation? {
        guard let shown, sheet == nil, faded != shown.id else { return nil }
        return shown
    }

    var body: some View {
        VStack(spacing: 0) {
            Color.clear.frame(height: 0)
            if let banner {
                GamePhotoInvitationBanner(invitation: banner, onOpen: { sheet = banner }, onLater: later)
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.xs)
                    .meeshyTransition(.move(edge: .top).combined(with: .opacity))
            }
        }
        .meeshyMotion(.rise, value: banner?.id)
        .onReceive(composerOpening.removeDuplicates()) { composerOpen = $0 }
        .task(id: reads ? userId : nil) { @MainActor in
            await feed.activate(userId: reads ? userId : nil)
        }
        .task(id: shown?.id) { @MainActor in
            guard let shown else { return }
            invitations.displayed(shown)
        }
        .task(id: banner?.id) { @MainActor in
            guard let banner else { return }
            UIAccessibility.post(notification: .announcement, argument: GamePhotoInvitationCopy.accessibility(banner.announce))
            guard await cancellableSleep(for: .seconds(GamePhotoInvitationGate.bannerSeconds)) else { return }
            faded = banner.id
        }
        // Refermer la feuille d'un glissement vaut « Plus tard », comme Échap sur le web.
        .sheet(item: $sheet, onDismiss: { if photo == nil, invitations.pending != nil { invitations.later() } }) { invitation in
            GamePhotoInvitationSheet(invitation: invitation, onStart: { start(invitation) }, onLater: later,
                                     onNever: never)
        }
        .fullScreenCover(item: $photo) { session in
            GamePhotoFlowView(session: session) {
                session.close()
                photo = nil
            }
        }
    }

    private func later() {
        sheet = nil
        invitations.later()
    }

    private func start(_ invitation: PendingPhotoInvitation) {
        sheet = nil
        let taken = invitations.consume() ?? invitation
        photo = GamePhotoSession(moment: taken.propose, notebook: GamePhotoNotebook.standard(userId: taken.userId))
    }

    private func never() {
        sheet = nil
        invitations.later()
        onOpenSettings()
    }
}

// MARK: - La bannière

private struct GamePhotoInvitationBanner: View {
    let invitation: PendingPhotoInvitation
    let onOpen: () -> Void
    let onLater: () -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            MeeStickerFilmView(filmID: "mee-coucou", animated: true, side: 40, animates: !reduceMotion, pixelCap: 160)
                .frame(width: 40, height: 40)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                Text(invitation.announce.kicker.uppercased())
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                Text(invitation.announce.title)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(GamePhotoInvitationCopy.accessibility(invitation.announce))
            Spacer(minLength: 0)
            Button {
                onOpen()
            } label: {
                Text(GamePhotoInvitationCopy.open)
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .bold))
                    .foregroundStyle(MeeshyColors.brandPrimary)
                    .padding(.horizontal, MeeshySpacing.sm)
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("game.photo.alert.open")
            Button(action: onLater) {
                Image(systemName: "xmark")
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(GamePhotoInvitationCopy.later)
            .accessibilityIdentifier("game.photo.alert.later")
        }
        .padding(.horizontal, MeeshySpacing.sm)
        .padding(.vertical, MeeshySpacing.xs)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous).fill(MeeshyColors.backgroundSecondary(isDark: colorScheme == .dark)))
        .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous)
            .strokeBorder(MeeshyColors.brandPrimary.opacity(0.22), lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("game.photo.alert.banner")
    }
}

// MARK: - La feuille

private struct GamePhotoInvitationSheet: View {
    let invitation: PendingPhotoInvitation
    let onStart: () -> Void
    let onLater: () -> Void
    let onNever: () -> Void

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            HStack(alignment: .bottom, spacing: MeeshySpacing.sm) {
                MeeStickerFilmView(filmID: "mee-coucou", animated: true, side: 64, animates: !reduceMotion, pixelCap: 240)
                    .frame(width: 64, height: 64)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(invitation.announce.kicker.uppercased())
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                    Text(invitation.announce.title)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .bold))
                        .foregroundStyle(theme.textPrimary)
                        .accessibilityAddTraits(.isHeader)
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(GamePhotoInvitationCopy.accessibility(invitation.announce))
                .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                preview
            }
            if let resume = GamePhotoInvitationCopy.resume(invitation) {
                Text(resume)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize))
                    .foregroundStyle(theme.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("game.photo.alert.resume")
            }
            HStack(spacing: MeeshySpacing.sm) {
                Button {
                    onStart()
                } label: {
                    Text(GamePhotoInvitationCopy.start)
                        .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, MeeshySpacing.lg)
                        .frame(minHeight: 44)
                        .background(Capsule().fill(MeeshyColors.brandPrimary))
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("game.photo.alert.start")
                Button(action: onLater) {
                    Text(GamePhotoInvitationCopy.later)
                        .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                        .padding(.horizontal, MeeshySpacing.sm)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("game.photo.alert.sheet_later")
            }
            Button(action: onNever) {
                Text(GamePhotoInvitationCopy.never)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .underline()
                    .foregroundStyle(theme.textMuted)
                    .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("game.photo.alert.never")
        }
        .padding(MeeshySpacing.lg)
        .frame(maxWidth: .infinity, alignment: .leading)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .accessibilityIdentifier("game.photo.alert.sheet")
    }

    /// L'aperçu de la carte de l'étape PROPOSÉE, dessinée ici : aucune requête.
    private var preview: some View {
        let width: CGFloat = 72
        let scale = width / PhotoFormat.story.size.width
        return GamePhotoCanvasView(moment: invitation.propose, dateLabel: GamePhotoComposer.dateLabel(Date()),
                                   format: .story, background: .card, referral: nil)
            .frame(width: PhotoFormat.story.size.width, height: PhotoFormat.story.size.height)
            .scaleEffect(scale, anchor: .topLeading)
            .frame(width: width, height: PhotoFormat.story.size.height * scale, alignment: .topLeading)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
            .accessibilityHidden(true)
    }
}
