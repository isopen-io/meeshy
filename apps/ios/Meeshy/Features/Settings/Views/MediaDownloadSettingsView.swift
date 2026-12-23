import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MediaDownloadPreferences is now defined in MeeshySDK
// (packages/MeeshySDK/Sources/MeeshySDK/Networking/MediaDownloadPreferences.swift).
// The store that persists it lives in MeeshyUI
// (MediaDownloadPreferencesStore.shared) and handles migration from the
// previous 6-booleans format automatically on first load.

struct MediaDownloadSettingsView: View {
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    @ObservedObject private var store: MediaDownloadPreferencesStore
    /// #9684 — à la prise de vue : l'original (défaut : non) et la version avec effets et cadre.
    @AppStorage(CaptureSavePolicy.savesOriginalKey) private var captureSavesOriginal = CaptureSavePolicy.standard.savesOriginal
    @AppStorage(CaptureSavePolicy.renderedModeKey) private var captureRenderedMode = CaptureSavePolicy.standard.renderedMode
    /// #17269 — à l'ouverture du composer : la caméra armée et la photothèque à mi-hauteur.
    @AppStorage(ComposerOpeningPreferences.armsCameraKey) private var openingArmsCamera = ComposerOpeningPreferences.standard.armsCamera
    @AppStorage(ComposerOpeningPreferences.opensLibraryKey) private var openingOpensLibrary = ComposerOpeningPreferences.standard.opensLibrary
    /// #9885 — à l'envoi : le lieu des photos (retiré par défaut, #11247) et la compression.
    @AppStorage(OutgoingImageLocationSetting.key) private var keepsPhotoLocation = OutgoingImageLocationSetting.standard
    @ObservedObject private var preferences: UserPreferencesManager
    @AppStorage(GalleryAutoSaveChoice.photosKey) private var autoSavesPhotos: Bool?
    @AppStorage(GalleryAutoSaveChoice.videosKey) private var autoSavesVideos: Bool?
    /// Le (i) ouvert : un seul à la fois sur l'écran.
    @State private var openNoteID: String?
    init(store: MediaDownloadPreferencesStore = .shared, preferences: UserPreferencesManager = .shared) {
        self.store = store
        self.preferences = preferences
    }

    private let accentColor = MeeshyColors.brandPrimaryHex

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            CollapsibleHeaderPage(
                title: String(localized: "settings.media.download.title", defaultValue: "Téléchargement auto", bundle: .main),
                onBack: { dismiss() },
                titleColor: theme.textPrimary,
                backArrowColor: Color(hex: accentColor),
                backgroundColor: theme.backgroundPrimary,
                content: { pageContent }
            )
        }
    }

    // MARK: - Content

    private var pageContent: some View {
        VStack(spacing: MeeshySpacing.xl) {
            autoSaveSection
            captureSaveSection
            composerOpeningSection
            outgoingSection
            receptionSection
            Spacer().frame(height: 40)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.lg)
    }

    // MARK: - Enregistrement automatique (#8307)

    private var autoSaveSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.media.autosave.header", defaultValue: "Galerie", bundle: .main),
                          icon: "photo.on.rectangle", color: accentColor)
            VStack(spacing: 0) {
                captureToggle(isOn: Binding(get: { autoSaveTypes.photos },
                                            set: { enregistre in setAutoSave(photos: enregistre, videos: autoSaveTypes.videos) }),
                              icon: "photo.fill", iconColor: accentColor,
                              title: String(localized: "settings.media.autosave.photos", defaultValue: "Photos reçues", bundle: .main),
                              note: SettingsInfoNotes.galleryAutosave)
                SettingsSeparator(tint: accentColor)
                captureToggle(isOn: Binding(get: { autoSaveTypes.videos },
                                            set: { enregistre in setAutoSave(photos: autoSaveTypes.photos, videos: enregistre) }),
                              icon: "play.rectangle.fill", iconColor: accentColor,
                              title: String(localized: "settings.media.autosave.videos", defaultValue: "Vidéos reçues", bundle: .main))
            }
            .background(SettingsSectionBackground(tint: accentColor))
        }
    }

    private var autoSaveTypes: GalleryAutoSaveTypes {
        GallerySaveLaw.autoSaveTypes(master: preferences.privacy.saveMediaToGallery,
                                     photos: autoSavesPhotos, videos: autoSavesVideos)
    }

    private func setAutoSave(photos: Bool, videos: Bool) {
        let types = GalleryAutoSaveTypes(photos: photos, videos: videos)
        autoSavesPhotos = types.photos
        autoSavesVideos = types.videos
        guard preferences.privacy.saveMediaToGallery != types.savesAny else { return }
        preferences.updatePrivacy { $0.saveMediaToGallery = types.savesAny }
    }

    // MARK: - À la prise de vue (#9684)

    private var captureSaveSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.media.capture.header", defaultValue: "À la prise de vue", bundle: .main),
                          icon: "camera.fill", color: MeeshyColors.indigo600Hex)
            VStack(spacing: 0) {
                captureToggle(isOn: $captureSavesOriginal, icon: "photo",
                              title: String(localized: "settings.media.capture.original.title",
                                            defaultValue: "Enregistrer l'original", bundle: .main),
                              note: SettingsInfoNotes.captureOriginal)
                SettingsSeparator(tint: MeeshyColors.indigo600Hex)
                captureToggle(isOn: Binding(get: { captureRenderedMode == .automatic },
                                            set: { captureRenderedMode = $0 ? .automatic : .manual }),
                              icon: "camera.filters",
                              title: String(localized: "settings.media.capture.rendered.title",
                                            defaultValue: "Version avec effets", bundle: .main),
                              note: SettingsInfoNotes.renderedCapture)
            }
            .background(SettingsSectionBackground(tint: MeeshyColors.indigo600Hex))
        }
    }

    // MARK: - À l'ouverture du composer (#17269)

    private var composerOpeningSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.media.opening.header",
                                        defaultValue: "À l'ouverture du composer", bundle: .main),
                          icon: "square.and.pencil", color: MeeshyColors.indigo600Hex)
            VStack(spacing: 0) {
                captureToggle(isOn: $openingArmsCamera, icon: "camera.viewfinder",
                              title: String(localized: "settings.media.opening.camera.title",
                                            defaultValue: "Armer la caméra", bundle: .main),
                              note: SettingsInfoNotes.cameraArming)
                SettingsSeparator(tint: MeeshyColors.indigo600Hex)
                captureToggle(isOn: $openingOpensLibrary, icon: "photo.on.rectangle",
                              title: String(localized: "settings.media.opening.library.title",
                                            defaultValue: "Ouvrir la photothèque", bundle: .main),
                              note: SettingsInfoNotes.libraryOpening)
            }
            .background(SettingsSectionBackground(tint: MeeshyColors.indigo600Hex))
        }
    }

    // MARK: - À l'envoi (#9885)

    private var outgoingSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.media.outgoing.header", defaultValue: "À l'envoi", bundle: .main),
                          icon: "paperplane.fill", color: MeeshyColors.indigo600Hex)
            VStack(spacing: 0) {
                captureToggle(isOn: Binding(get: { preferences.document.compressImagesOnUpload },
                                            set: { compresse in preferences.updateDocument { $0.compressImagesOnUpload = compresse } }),
                              icon: "arrow.down.right.and.arrow.up.left",
                              title: String(localized: "settings.media.outgoing.compress.title",
                                            defaultValue: "Compression forte", bundle: .main),
                              note: SettingsInfoNotes.compression)
                SettingsSeparator(tint: MeeshyColors.indigo600Hex)
                captureToggle(isOn: $keepsPhotoLocation, icon: "location",
                              title: String(localized: "settings.media.outgoing.location.title",
                                            defaultValue: "Conserver le lieu des photos", bundle: .main),
                              subtitle: String(localized: "settings.media.outgoing.location.subtitle",
                                               defaultValue: "Retiré avant l'envoi par défaut. Gardé, il suit la précision du partage.",
                                               bundle: .main))
            }
            .background(SettingsSectionBackground(tint: MeeshyColors.indigo600Hex))
        }
    }

    /// La rangée du SDK (#25634) : pastille, titre, (i) et sous-titre en un seul
    /// dessin, plus de copie locale ; l'interrupteur se nomme par le titre.
    private func captureToggle(
        isOn: Binding<Bool>,
        icon: String,
        iconColor: String = MeeshyColors.indigo600Hex,
        title: String,
        subtitle: String? = nil,
        note: MeeshyInfoNote? = nil
    ) -> some View {
        SettingsRow(icon: icon, title: title, subtitle: subtitle, color: iconColor,
                    note: note, openNoteID: $openNoteID) {
            Toggle("", isOn: isOn)
                .labelsHidden()
                .tint(Color(hex: accentColor))
                .accessibilityLabel(title)
        }
    }

    // MARK: - À la réception : une rangée par type

    /// Quatre types × quatre politiques faisaient seize rangées radio au repos :
    /// une rangée par type montre désormais sa valeur, et le choix s'ouvre dans
    /// un menu ancré à la rangée.
    private var receptionSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.media.download.section", defaultValue: "À la réception", bundle: .main),
                                  icon: "arrow.down.circle.fill", color: MeeshyColors.indigo600Hex)
            SettingsCard(tint: MeeshyColors.indigo600Hex) {
                policyRow(title: String(localized: "settings.media.download.images", defaultValue: "Images", bundle: .main),
                          icon: "photo.fill", color: MeeshyColors.brandPrimaryHex, binding: $store.preferences.image)
                SettingsSeparator(tint: MeeshyColors.indigo600Hex)
                policyRow(title: String(localized: "settings.media.download.audio", defaultValue: "Audio", bundle: .main),
                          icon: "waveform", color: MeeshyColors.indigo600Hex, binding: $store.preferences.audio)
                SettingsSeparator(tint: MeeshyColors.indigo600Hex)
                policyRow(title: String(localized: "settings.media.download.audio_translation", defaultValue: "Traductions audio", bundle: .main),
                          icon: "character.bubble.fill", color: MeeshyColors.indigo400Hex, binding: $store.preferences.audioTranslation)
                SettingsSeparator(tint: MeeshyColors.indigo600Hex)
                policyRow(title: String(localized: "settings.media.download.video", defaultValue: "Vidéo", bundle: .main),
                          icon: "play.rectangle.fill", color: MeeshyColors.indigo300Hex, binding: $store.preferences.video)
            }
        }
    }

    /// La rangée entière ouvre le menu système, ancré à elle ; la valeur se lit
    /// en fin de rangée, les glyphes de politique restent dans les items.
    /// VoiceOver entend « Images, Wi-Fi seul ».
    private func policyRow(title: String, icon: String, color: String, binding: Binding<AutoDownloadPolicy>) -> some View {
        Menu {
            Picker(title, selection: binding) {
                ForEach(AutoDownloadPolicy.allCases, id: \.self) { policy in
                    Label(policy.shortLabel, systemImage: policyIcon(policy)).tag(policy)
                }
            }
            .pickerStyle(.inline)
        } label: {
            SettingsRow(icon: icon, title: title, color: color) {
                HStack(spacing: MeeshySpacing.xs) {
                    Text(binding.wrappedValue.shortLabel)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                        .foregroundStyle(theme.textMuted)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                }
            }
        }
        .buttonStyle(.plain)
        .accessibilityLabel(title)
        .accessibilityValue(binding.wrappedValue.shortLabel)
    }

    private func policyIcon(_ policy: AutoDownloadPolicy) -> String {
        switch policy {
        case .always:              return "infinity"
        case .wifiAndGoodCellular: return "antenna.radiowaves.left.and.right"
        case .wifiOnly:            return "wifi"
        case .never:               return "xmark.octagon"
        }
    }
}
