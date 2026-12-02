package me.meeshy.app.push

/**
 * Le destinataire d'une bannière posée pour un AUTRE compte enregistré que le compte actif (#21303) : son identifiant
 * distingue la bannière de celle du compte actif pour la même conversation, son nom court est écrit sur la bannière.
 */
data class BannerAddressee(val accountId: String, val name: String)
