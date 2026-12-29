import SwiftUI
import PhotosUI
import MeeshySDK
import MeeshyUI

// MARK: - Carte « Montre-toi » (#17236)

/// La carte « Montre-toi » : un aperçu du profil TEL QUE LES AUTRES LE VERRONT
/// — bannière, avatar qui la chevauche, nom et pseudo — où chaque image se
/// touche pour être choisie, retouchée et envoyée. Le sélecteur, la retouche
/// de la capture caméra (`EntityImageRetouch`, formats `.avatar` / `.banner`,
/// #17251) et l'envoi (`ProfileImageUploading`) sont ceux de l'écran Profil.
///
/// Tant qu'aucune image n'est posée, la seule sortie est « Plus tard », au
/// premier plan — jamais un « Continuer » inerte (même règle que la carte 4).
struct OnboardingProfileCard: View {
    @ObservedObject var model: OnboardingViewModel
    @ObservedObject var profile: OnboardingProfileModel
    let isDark: Bool

    @State private var avatarItem: PhotosPickerItem?
    @State private var bannerItem: PhotosPickerItem?
    @State private var avatarForEditor: UIImage?
    @State private var bannerForEditor: UIImage?
    /// Mon compte VIVANT : un décor équipé depuis la feuille se peint aussitôt sur l'aperçu (#25899).
    @State private var account = AuthManager.shared.currentUser

    var body: some View {
        OnboardingCardLayout(
            title: String(localized: "onboarding.profile.title", bundle: .main),
            message: String(localized: "onboarding.profile.body", bundle: .main),
            isDark: isDark,
            primary: primary,
            secondary: secondary,
            illustration: { EmptyView() },
            content: {
                VStack(spacing: MeeshySpacing.lg) {
                    preview
                    if !profile.failedSlots.isEmpty { failureNotice }
                    if profile.pickUnreadable { failureLabel(ProfileEditImageCopy.retouchFailed) }
                    ProfileDecorEntry(user: account, onOpenShop: nil, onPickBanner: { bannerItem = $0 })
                }
            }
        )
        .onReceive(AuthManager.shared.$currentUser) { account = $0 }
        .modifier(OnboardingProfilePicker(profile: profile, slot: .avatar, format: .avatar,
                                          item: $avatarItem, image: $avatarForEditor) { edited in
            Task { await profile.choose(edited, for: .avatar) }
        })
        .modifier(OnboardingProfilePicker(profile: profile, slot: .banner, format: .banner,
                                          item: $bannerItem, image: $bannerForEditor) { edited in
            Task { await profile.choose(edited, for: .banner) }
        })
    }

    private var primary: OnboardingAction {
        let chosen = profile.isDressed
        let title = chosen
            ? String(localized: "onboarding.continue", bundle: .main)
            : String(localized: "onboarding.later", bundle: .main)
        return OnboardingAction(
            title: title,
            identifier: chosen ? "onboarding.profile.continue" : "onboarding.profile.later"
        ) {
            Task { await model.continueFromProfile() }
        }
    }

    private var secondary: OnboardingAction? {
        guard profile.isDressed else { return nil }
        return OnboardingAction(title: String(localized: "onboarding.later", bundle: .main),
                                identifier: "onboarding.profile.skip") {
            Task { await model.later() }
        }
    }

    // MARK: L'aperçu

    /// Les deux sélecteurs sont FRÈRES, jamais l'un dans l'autre (#17251) :
    /// toucher l'avatar n'ouvre que le sien, et rien n'enchaîne sur la bannière.
    private var preview: some View {
        let banner = profile.banner.shown
        let bannerStage = stage(.banner)
        let name = model.userDisplayName
        let avatarURL = model.userAvatarURL
        let avatar = profile.avatar.shown
        let avatarStage = stage(.avatar)
        let dark = isDark
        let owner = account
        return VStack(spacing: MeeshySpacing.sm) {
            ZStack(alignment: .bottom) {
                PhotosPicker(selection: $bannerItem, matching: .images) {
                    OnboardingProfileBannerTile(image: banner, account: owner, stage: bannerStage, isDark: dark)
                }
                .buttonStyle(.plain)
                .disabled(bannerStage != nil)
                .accessibilityLabel(String(localized: "onboarding.profile.banner.pick", bundle: .main))
                .accessibilityIdentifier("onboarding.profile.banner")
                .padding(.bottom, EntityBannerLayout.avatarOverlap(footprint: OnboardingProfileAvatarTile.size))
                PhotosPicker(selection: $avatarItem, matching: .images) {
                    OnboardingProfileAvatarTile(name: name, avatarURL: avatarURL, image: avatar,
                                                ring: ProfileOwnAvatar.ring(of: owner), stage: avatarStage, isDark: dark)
                }
                .buttonStyle(.plain)
                .disabled(avatarStage != nil)
                .accessibilityLabel(String(localized: "onboarding.profile.avatar.pick", bundle: .main))
                .accessibilityIdentifier("onboarding.profile.avatar")
            }
            identity
        }
    }

    /// Ce que l'anneau d'une image dit : elle se lit, ou elle part ; `nil` au repos.
    private func stage(_ slot: ProfileImageSlot) -> String? {
        guard profile.isBusy(slot) else { return nil }
        return profile.image(for: slot).isUploading
            ? String(localized: "onboarding.profile.uploading", bundle: .main)
            : AttachmentPreparationStage.loading.spokenLabel
    }

    private var identity: some View {
        VStack(spacing: MeeshySpacing.xxs) {
            Text(verbatim: model.userDisplayName)
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .bold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
            if let username = model.userHandle {
                Text(verbatim: "@" + username)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
            }
        }
        .multilineTextAlignment(.center)
        .accessibilityElement(children: .combine)
    }

    private var failureNotice: some View {
        HStack(spacing: MeeshySpacing.sm) {
            failureLabel(String(localized: "onboarding.profile.failed", bundle: .main))
            Spacer(minLength: MeeshySpacing.sm)
            Button {
                Task { await profile.retryFailed() }
            } label: {
                Text(String(localized: "onboarding.profile.retry", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.indigo500)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("onboarding.profile.retry")
        }
    }

    private func failureLabel(_ text: String) -> some View {
        Label(text, systemImage: "exclamationmark.circle.fill")
            .font(MeeshyFont.relative(MeeshyFont.subheadSize))
            .foregroundStyle(MeeshyColors.error)
    }
}

// MARK: - La bannière et l'avatar

private struct OnboardingProfileBannerTile: View {
    let image: UIImage?
    let account: MeeshyUser?
    /// Ce qui se prépare sur l'image, en toutes lettres ; `nil` au repos.
    let stage: String?
    let isDark: Bool

    var body: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.lg)
            .fill(MeeshyColors.brandGradient)
            .entityBanner(.card)
            .overlay { content }
            .overlay {
                if let frame = ProfileOwnBanner.frame(of: account) { BannerFrameView(design: frame).equatable() }
            }
            .overlay(alignment: .topTrailing) {
                if let stage { OnboardingProfileProgress(label: stage).padding(MeeshySpacing.sm) }
            }
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
            .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
    }

    /// L'image choisie, sinon ce que mon compte peint déjà (photo ou fond équipé), sinon l'invitation — posée
    /// au-dessus de ce que l'avatar recouvre, pour se lire en entier.
    @ViewBuilder
    private var content: some View {
        let paint = ProfileOwnBanner.paint(of: account)
        if let image {
            Image(uiImage: image).resizable().scaledToFill()
        } else if paint != .plain {
            ProfileBannerPaintView(paint: paint, thumbHash: account?.bannerThumbHash,
                                   accentHex: account?.profileAccentHex ?? MeeshyColors.brandPrimaryHex, isDark: isDark,
                                   height: EntityBannerLayout.maxHeight(.card))
        } else {
            Label(String(localized: "onboarding.profile.banner.add", bundle: .main), systemImage: "photo.fill")
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(.white)
                .padding(.bottom, EntityBannerLayout.avatarOverlap(footprint: OnboardingProfileAvatarTile.size))
        }
    }
}

private struct OnboardingProfileAvatarTile: View {
    static let size: CGFloat = 96

    let name: String
    let avatarURL: String?
    let image: UIImage?
    let ring: AvatarRingDesign?
    /// Ce qui se prépare sur l'image, en toutes lettres ; `nil` au repos.
    let stage: String?
    let isDark: Bool

    var body: some View {
        face
            .frame(width: Self.size, height: Self.size)
            .clipShape(Circle())
            .overlay {
                if ring == nil { Circle().stroke(MeeshyColors.backgroundPrimary(isDark: isDark), lineWidth: 4) }
            }
            .avatarRing(ring, avatarSize: Self.size)
            .overlay {
                if let stage { OnboardingProfileProgress(label: stage) }
            }
            .overlay(alignment: .bottomTrailing) { badge }
            .contentShape(Circle())
    }

    @ViewBuilder
    private var face: some View {
        if let image {
            Image(uiImage: image).resizable().scaledToFill()
        } else {
            MeeshyAvatar(name: name.isEmpty ? "?" : name, context: .profileBanner,
                         accentColor: DynamicColorGenerator.colorForName(name), avatarURL: avatarURL)
                .frame(width: Self.size, height: Self.size)
        }
    }

    private var badge: some View {
        Image(systemName: image == nil && avatarURL == nil ? "plus" : "camera.fill")
            .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .bold))
            .foregroundStyle(.white)
            .frame(width: 30, height: 30)
            .background(Circle().fill(MeeshyColors.brandGradient))
            .overlay(Circle().stroke(MeeshyColors.backgroundPrimary(isDark: isDark), lineWidth: 2))
            .accessibilityHidden(true)
    }
}

/// La lecture de l'image choisie, puis son envoi : l'anneau du kit, jamais un voile sur l'image.
private struct OnboardingProfileProgress: View {
    let label: String

    var body: some View {
        MeeshyProgressRing(progress: nil, label: label, diameter: MeeshyIconSize.xxxl, scrim: true, tone: .deep)
    }
}

// MARK: - Choisir puis retoucher, comme l'écran Profil

/// Annuler la retouche ne pose aucune image et n'envoie rien (#17251).
private struct OnboardingProfilePicker: ViewModifier {
    let profile: OnboardingProfileModel
    let slot: ProfileImageSlot
    let format: EntityImageFormat
    @Binding var item: PhotosPickerItem?
    @Binding var image: UIImage?
    let onAccept: (UIImage) -> Void

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: item) { _, newItem in
                guard let newItem else { return }
                Task {
                    let picked = await profile.read(slot) { await EntityImageIntake.image(from: newItem) }
                    if picked == nil { item = nil }
                    image = picked
                }
            }
            .fullScreenCover(item: $image) { picked in
                EntityImageRetouch(image: picked, format: format, onDone: { edited in
                    image = nil
                    item = nil
                    onAccept(edited)
                }, onCancel: {
                    image = nil
                    item = nil
                })
            }
    }
}
