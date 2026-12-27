import SwiftUI
import SafariServices
import MeeshySDK
import MeeshyUI

/// Compact OpenGraph preview rendered below a message bubble when the text
/// contains a URL. Loads its own metadata through `LinkPreviewStore`
/// (no ViewModel coupling) so we can reuse the component in reply previews,
/// starred-message rows, etc. without threading data through ten layers.
struct LinkPreviewCard: View {
    let urlString: String
    let accentColor: String
    let isDark: Bool
    /// Qui lit la page : sans réponse de l'hôte, l'appareil (#26656).
    var reading: LinkPreviewReading = .onDevice

    // NOT an `@ObservedObject`: observing the store's global `@Published cache`
    // made EVERY link card in the conversation re-evaluate its body whenever
    // ANY URL's metadata landed. The card now drives its own LOCAL state from
    // an awaitable per-URL resolve, so it re-renders only when ITS url resolves.
    private let store = LinkPreviewStore.shared
    @State private var metadata: LinkMetadata?
    @State private var didResolve = false
    @State private var showSafari = false

    private var accent: Color { Color(hex: accentColor) }
    private var fallbackHost: String { URL(string: urlString)?.host ?? urlString }

    // VoiceOver identity, mirroring the three visual states of `content`. The
    // populated card reads its metadata as a sentence; the terminal and loading
    // shells fall back to the host so the element is never anonymous.
    private var accessibilityLabelText: String {
        if let meta = metadata, meta.hasAnyVisibleField {
            let joined = [
                meta.siteName?.nilIfBlank ?? meta.host,
                meta.title?.nilIfBlank,
                meta.description?.nilIfBlank
            ]
            .compactMap { $0 }
            .joined(separator: ". ")
            return String(localized: "linkpreview.a11y.label",
                          defaultValue: "Aperçu du lien : \(joined)",
                          bundle: .main)
        }
        if didResolve {
            return String(localized: "linkpreview.a11y.label-failed",
                          defaultValue: "Lien vers \(fallbackHost)",
                          bundle: .main)
        }
        return String(localized: "linkpreview.a11y.label-loading",
                      defaultValue: "Aperçu du lien en cours de chargement, \(fallbackHost)",
                      bundle: .main)
    }

    private var accessibilityHintText: String {
        String(localized: "linkpreview.a11y.hint",
               defaultValue: "Ouvre le lien dans le navigateur",
               bundle: .main)
    }

    var body: some View {
        content
        // VoiceOver swept the card as disconnected fragments (uppercase site
        // name, title, description, thumbnail) with no coherent identity, no
        // "opens in browser" affordance, and no link trait. Collapse the
        // fragments into one element that reads the preview as a sentence and
        // announces itself as a link.
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabelText)
        .accessibilityHint(accessibilityHintText)
        .accessibilityAddTraits(.isLink)
        // Toucher d'une carte (#25071) : elle s'enfonce, puis ouvre le lien au toucher franc.
        .contentShape(Rectangle())
        .modifier(OpensCard { showSafari = true })
        // Resolve OG metadata into LOCAL state, keyed by url so it runs once per
        // URL (and re-runs only if this recycled cell rebinds to a different
        // message). The store returns cached/known-failed data instantly; a real
        // network fetch happens at most once per URL across the conversation.
        .task(id: urlString) {
            metadata = await store.resolvedMetadata(for: urlString, reading: reading)
            didResolve = true
        }
        .sheet(isPresented: $showSafari) {
            if let url = URL(string: urlString) {
                SafariView(url: url)
                    .ignoresSafeArea()
            }
        }
    }

    @ViewBuilder
    private var content: some View {
        if let meta = metadata, meta.hasAnyVisibleField {
            populatedCard(meta)
        } else if didResolve {
            // Resolved with no usable metadata (404, non-HTML, empty OG): a
            // STATIC terminal card — never an endless spinner. The old skeleton
            // span forever for permanently-failing URLs.
            failedCard
        } else {
            skeletonCard
        }
    }

    private func populatedCard(_ meta: LinkMetadata) -> some View {
        HStack(alignment: .top, spacing: 0) {
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(accent)
                .frame(width: 3)

            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                if let siteName = meta.siteName?.nilIfBlank ?? meta.host {
                    Text(siteName)
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                        .foregroundStyle(accent)
                        .textCase(.uppercase)
                        .tracking(0.3)
                        .lineLimit(1)
                }
                if let title = meta.title?.nilIfBlank {
                    Text(title)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(isDark ? MeeshyColors.indigo50 : MeeshyColors.indigo950)
                        .lineLimit(2)
                }
                if let description = meta.description?.nilIfBlank {
                    Text(description)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(isDark ? MeeshyColors.indigo400 : MeeshyColors.indigo700.opacity(MeeshyOpacity.heavy))
                        .lineLimit(2)
                }
            }
            .padding(.leading, MeeshySpacing.smPlus)
            .padding(.vertical, MeeshySpacing.sm)
            .padding(.trailing, MeeshySpacing.smPlus)

            Spacer(minLength: 0)

            if let imageURL = meta.imageURL, !imageURL.isEmpty {
                thumbnail(imageURL)
            }
        }
        .frame(minHeight: 64)
        .background(cardBackground)
        .overlay(cardBorder)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
    }

    private var skeletonCard: some View {
        HStack(spacing: MeeshySpacing.sm) {
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(accent)
                .frame(width: 3)
            VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
                Text(fallbackHost)
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(accent)
                    .lineLimit(1)
                Text(urlString)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(isDark ? MeeshyColors.indigo400 : MeeshyColors.indigo700.opacity(0.6))
                    .lineLimit(1)
            }
            .padding(.vertical, MeeshySpacing.sm)
            Spacer(minLength: 0)
            ProgressView()
                .scaleEffect(0.6)
                .padding(.trailing, MeeshySpacing.smPlus)
        }
        // Match `populatedCard`'s floor so the skeleton → populated transition
        // doesn't change the card's height and shift the bubble on load.
        .frame(minHeight: 64)
        .background(cardBackground)
        .overlay(cardBorder)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
    }

    /// Terminal state when the URL has no usable OG metadata: same shell as the
    /// skeleton (host + url, stable 64-pt floor) but a static link glyph instead
    /// of a spinner — the card stops "loading forever".
    private var failedCard: some View {
        HStack(spacing: MeeshySpacing.sm) {
            RoundedRectangle(cornerRadius: 2, style: .continuous)
                .fill(accent)
                .frame(width: 3)
            VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
                Text(fallbackHost)
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(accent)
                    .lineLimit(1)
                Text(urlString)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(isDark ? MeeshyColors.indigo400 : MeeshyColors.indigo700.opacity(0.6))
                    .lineLimit(1)
            }
            .padding(.vertical, MeeshySpacing.sm)
            Spacer(minLength: 0)
            Image(systemName: "link")
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .semibold))
                .foregroundStyle(accent.opacity(0.6))
                .padding(.trailing, MeeshySpacing.md)
        }
        .frame(minHeight: 64)
        .background(cardBackground)
        .overlay(cardBorder)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
    }

    private func thumbnail(_ urlString: String) -> some View {
        // CachedAsyncImage (vs raw AsyncImage) caches the fetch and decodes the
        // og:image at the displayed size instead of full resolution — a 1200×630
        // preview image rendered into a 72-pt tile was decoding a multi-MB bitmap
        // and re-downloading on every scroll-in. targetSize keeps the smaller
        // dimension crisp for the .fill while capping the decode well under the
        // pipeline's 1200 px default.
        CachedAsyncImage(
            url: urlString,
            targetSize: CGSize(width: 150, height: 150)
        ) {
            Rectangle()
                .fill(accent.opacity(MeeshyOpacity.subtle))
                .overlay(
                    Image(systemName: "link")
                        .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .semibold))
                        .foregroundStyle(accent.opacity(0.6))
                )
        }
        .aspectRatio(contentMode: .fill)
        .frame(width: 72, height: 72)
        .clipped()
    }

    private var cardBackground: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
            .fill(isDark ? MeeshyColors.indigo950.opacity(MeeshyOpacity.strong) : MeeshyColors.indigo50)
    }

    private var cardBorder: some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
            .stroke(accent.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline)
    }
}

private struct SafariView: UIViewControllerRepresentable {
    let url: URL

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let controller = SFSafariViewController(url: url)
        controller.preferredBarTintColor = .clear
        controller.dismissButtonStyle = .close
        return controller
    }

    func updateUIViewController(_ uiViewController: SFSafariViewController, context: Context) {}
}

private extension String {
    var nilIfBlank: String? {
        let trimmed = trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}
