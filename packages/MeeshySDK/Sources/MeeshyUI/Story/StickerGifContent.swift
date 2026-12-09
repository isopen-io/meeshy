import SwiftUI
import UIKit
import MeeshySDK

// MARK: - Le contenu de la puce GIF (#22998, #22991)

/// **La grille KLIPY de la vue à plat.** La recherche de la vue (en tête, avec
/// l'invite « Search KLIPY ») pilote le fil ; une bascule GIF · Stickers choisit
/// ce que KLIPY sert ; l'avertissement d'adresse IP passe en premier dans une
/// conversation chiffrée de bout en bout. Les médias se chargent depuis le CDN
/// de KLIPY, tels quels.
struct StickerGifContent: View {
    let shelf: StickerGifShelf
    let query: String
    let accent: Color

    @StateObject private var feed: StickerGifFeed
    @State private var kind: KlipyKind = .gifs

    init(shelf: StickerGifShelf, query: String, accent: Color) {
        self.shelf = shelf
        self.query = query
        self.accent = accent
        _feed = StateObject(wrappedValue: StickerGifFeed(shelf: shelf))
    }

    private var wanted: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
    private let columns = [GridItem(.adaptive(minimum: 104), spacing: MeeshySpacing.sm)]

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if let notice = shelf.privacyNotice { StickerGifPrivacyNotice(text: notice, accent: accent) }
            kindPicker
            content
            attribution
        }
        .task(id: "\(kind.rawValue)|\(wanted)") {
            if !wanted.isEmpty { try? await Task.sleep(nanoseconds: 300_000_000) }
            guard !Task.isCancelled else { return }
            await feed.load(query: wanted, kind: kind)
        }
    }

    private var kindPicker: some View {
        Picker(String(localized: "sticker.gif.kind.label", defaultValue: "Ce que KLIPY montre", bundle: .module),
               selection: $kind) {
            Text(String(localized: "sticker.gif.kind.gifs", defaultValue: "GIF", bundle: .module)).tag(KlipyKind.gifs)
            Text(String(localized: "sticker.gif.kind.stickers", defaultValue: "Stickers", bundle: .module)).tag(KlipyKind.stickers)
        }
        .pickerStyle(.segmented)
        .tint(accent)
    }

    @ViewBuilder
    private var content: some View {
        switch feed.state {
        case .idle, .loading:
            ProgressView().tint(accent).frame(maxWidth: .infinity, minHeight: 120)
        case .empty:
            StickerGifStateLine(symbol: "magnifyingglass",
                                text: String(localized: "sticker.gif.empty", defaultValue: "KLIPY n'a rien trouvé", bundle: .module))
        case .failed:
            StickerGifStateLine(symbol: "wifi.exclamationmark",
                                text: String(localized: "sticker.gif.failed", defaultValue: "KLIPY ne répond pas pour l'instant", bundle: .module))
        case .loaded:
            grid
        }
    }

    private var grid: some View {
        LazyVGrid(columns: columns, spacing: MeeshySpacing.sm) {
            ForEach(feed.items) { media in
                Button {
                    HapticFeedback.light()
                    Task { await feed.pick(media, query: wanted) }
                } label: {
                    KlipyPreviewCell(media: media)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(media.title.isEmpty ? String(localized: "sticker.gif.item", defaultValue: "GIF", bundle: .module) : media.title)
                .onAppear { if media.id == feed.items.last?.id { Task { await feed.loadMore() } } }
            }
        }
    }

    private var attribution: some View {
        Text(String(localized: "sticker.gif.poweredBy", defaultValue: "Powered by KLIPY", bundle: .module))
            .font(MeeshyFont.relative(11, weight: .semibold))
            .foregroundStyle(.secondary)
            .frame(maxWidth: .infinity, alignment: .center)
            .padding(.top, MeeshySpacing.sm)
    }
}

/// L'avertissement d'une conversation chiffrée : la recherche part chez KLIPY, qui voit l'adresse IP.
private struct StickerGifPrivacyNotice: View {
    let text: String
    let accent: Color

    var body: some View {
        Label {
            Text(text).font(MeeshyFont.relative(12)).foregroundStyle(.primary)
        } icon: {
            Image(systemName: "lock.shield").foregroundStyle(accent)
        }
        .padding(MeeshySpacing.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(accent.opacity(MeeshyOpacity.subtle), in: RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}

private struct StickerGifStateLine: View {
    let symbol: String
    let text: String

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Image(systemName: symbol).font(.system(size: 22, weight: .semibold)).foregroundStyle(.secondary)
            Text(text).font(MeeshyFont.relative(13)).foregroundStyle(.secondary).multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 36)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - La miniature animée

/// La miniature d'un GIF de KLIPY : chargée depuis son CDN (le cache HTTP de
/// l'appareil d'abord), décodée en petit par la mémoire bornée des animations,
/// jouée si elle s'anime.
struct KlipyPreviewCell: View {
    let media: KlipyMedia
    @State private var animated: AnimatedImageDecoder.Decoded?
    @State private var still: UIImage?

    static let maxPixelSize = 240

    var body: some View {
        ZStack {
            Color.primary.opacity(MeeshyOpacity.subtle)
            if let animated {
                AnimatedImageView(decoded: animated, contentMode: .scaleAspectFill)
            } else if let still {
                Image(uiImage: still).resizable().scaledToFill()
            }
        }
        .aspectRatio(max(0.5, min(2, CGFloat(media.preview.width) / CGFloat(max(1, media.preview.height)))), contentMode: .fit)
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous))
        .contentShape(Rectangle())
        .task(id: media.preview.url) { await load() }
    }

    private func load() async {
        guard let (data, _) = try? await URLSession.shared.data(from: media.preview.url), !Task.isCancelled else { return }
        if let decoded = AnimatedImageMemo.decoded(key: media.preview.url.absoluteString, bytes: data, maxPixelSize: Self.maxPixelSize) {
            animated = decoded
        } else {
            still = UIImage(data: data)
        }
    }
}
