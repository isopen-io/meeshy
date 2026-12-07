package me.meeshy.app.contacts

import me.meeshy.sdk.model.FriendRequestUser
import me.meeshy.sdk.model.friend.resolvedName

/** Le nom qu'une ligne d'ami montre : le nom donné, sinon le profil, sinon le pseudo, sinon « ? ». */
internal val FriendRequestUser.shownName: String
    get() = resolvedName.ifBlank { username.ifBlank { "?" } }
