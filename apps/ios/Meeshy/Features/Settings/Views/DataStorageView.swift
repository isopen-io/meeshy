import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

struct DataStorageView: View {
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    @State private var cacheSize: Int = 0

    private let accentColor = MeeshyColors.brandPrimaryHex

    var body: some View {
        ZStack {
            theme.backgroundGradient.ignoresSafeArea()

            CollapsibleHeaderPage(
                title: String(localized: "settings.data.storage.title", defaultValue: "Stockage", bundle: .main),
                onBack: { dismiss() },
                titleColor: theme.textPrimary,
                backArrowColor: Color(hex: accentColor),
                backgroundColor: theme.backgroundPrimary,
                content: { pageContent }
            )
        }
        .task {
            await loadCacheSize()
        }
    }

    // MARK: - Content

    private var pageContent: some View {
        VStack(spacing: MeeshySpacing.xl) {
            cacheSection
            // Purge SÉLECTIVE (type × domaine). Vit dans MeeshyUI pour que
            // ses libellés soient servis par le catalogue du module —
            // `bundle: .module` — plutôt que par celui de l'app.
            SelectiveCachePurgeView()
            Spacer().frame(height: 40)
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.lg)
    }

    // MARK: - Cache Section

    private var cacheSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.data.storage.section.cache", defaultValue: "Cache média", bundle: .main), icon: "externaldrive.fill", color: accentColor)

            SettingsCard(tint: accentColor) {
                SettingsRow(icon: "folder.fill",
                            title: String(localized: "settings.data.storage.cache.description", defaultValue: "Chargé plus vite, vidé après 7 jours.", bundle: .main),
                            color: accentColor) {
                    Text(MediaFormat.bytes(Int64(cacheSize)))
                        .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                        .foregroundStyle(Color(hex: accentColor))
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    // MARK: - Actions

    private func loadCacheSize() async {
        let imageSize = await CacheCoordinator.shared.images.estimatedDiskBytes()
        let audioSize = await CacheCoordinator.shared.audio.estimatedDiskBytes()
        let videoSize = await CacheCoordinator.shared.video.estimatedDiskBytes()
        let thumbnailSize = await CacheCoordinator.shared.thumbnails.estimatedDiskBytes()
        cacheSize = imageSize + audioSize + videoSize + thumbnailSize
    }
}
