import SwiftUI

public struct EmojiCategory: Identifiable, Sendable {
    public var id: String { name }
    public let name: String
    public let icon: String
    public let emojis: [String]

    public init(name: String, icon: String, emojis: [String]) {
        self.name = name; self.icon = icon; self.emojis = emojis
    }

    public static let all: [EmojiCategory] = [
        EmojiCategory(name: String(localized: "emoji.category.reactions", defaultValue: "Réactions", bundle: .module), icon: "🔥", emojis: [
            "❤️", "😂", "🔥", "👏", "😮", "😢", "🥰", "😍",
            "💯", "🙏", "🤣", "😭", "✨", "🎉", "💪", "👍",
            "😊", "💕", "🤩", "😘", "❤️‍🔥", "🥺", "😎", "👀",
            "🫶", "💖", "😅", "🤔", "🥳", "💀", "😏", "🙌",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.faces", defaultValue: "Visages", bundle: .module), icon: "😀", emojis: [
            "😀", "😃", "😄", "😁", "😆", "🥹", "😊", "😇",
            "🙂", "😉", "😌", "😍", "🥰", "😘", "😗", "😙",
            "🥲", "😋", "😛", "😜", "🤪", "😝", "🤑", "🤗",
            "🤭", "🫢", "🫣", "🤫", "🤔", "🫡", "🤐", "🤨",
            "😐", "😑", "😶", "🫥", "😏", "😒", "🙄", "😬",
            "😮‍💨", "🤥", "🫨", "😞", "😔", "😪", "🤤", "😴",
            "😷", "🤒", "🤕", "🤢", "🤮", "🥵", "🥶", "🥴",
            "😵", "🤯", "🤠", "🥳", "🥸", "😎", "🤓", "🧐",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.gestures", defaultValue: "Gestes", bundle: .module), icon: "👋", emojis: [
            "👍", "👎", "👏", "🙌", "🫶", "🙏", "💪", "✊",
            "👊", "🤛", "🤜", "🤝", "👋", "🤚", "🖐️", "✋",
            "🖖", "🫱", "🫲", "🫳", "🫴", "👌", "🤌", "🤏",
            "✌️", "🤞", "🫰", "🤟", "🤘", "🤙", "👈", "👉",
            "👆", "🖕", "👇", "☝️", "🫵", "👐", "🤲", "🦾",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.hearts", defaultValue: "Coeurs", bundle: .module), icon: "❤️", emojis: [
            "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍",
            "🤎", "💔", "❤️‍🔥", "❤️‍🩹", "❣️", "💕", "💞", "💓",
            "💗", "💖", "💘", "💝", "💟", "♥️", "🫀", "💋",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.animals", defaultValue: "Animaux", bundle: .module), icon: "🐶", emojis: [
            "🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼",
            "🐻‍❄️", "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵",
            "🙈", "🙉", "🙊", "🐔", "🐧", "🐦", "🐤", "🦄",
            "🐝", "🦋", "🐌", "🐙", "🦑", "🐠", "🐡", "🐬",
        ]),
        EmojiCategory(name: String(localized: "emoji.category.objects", defaultValue: "Objets", bundle: .module), icon: "🎁", emojis: [
            "🎁", "🎈", "🎉", "🎊", "🎂", "🍰", "🥂", "🍾",
            "🏆", "🥇", "🎯", "🎮", "🎲", "🎭", "🎬", "🎤",
            "🎧", "🎵", "🎶", "🎸", "🥁", "🎺", "🎨", "🖌️",
            "📸", "📱", "💻", "⌚", "💡", "🔮", "💎", "🪄",
        ]),
    ]
}
