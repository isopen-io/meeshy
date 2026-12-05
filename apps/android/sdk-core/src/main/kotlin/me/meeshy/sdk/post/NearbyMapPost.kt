package me.meeshy.sdk.post

import me.meeshy.sdk.model.ApiPost
import me.meeshy.sdk.model.relation.MapPublication

/** Une publication du cadre de la carte : son épingle, et le post servi que la liste lit (`null` s'il est illisible). */
data class NearbyMapPost(val publication: MapPublication, val post: ApiPost?)
