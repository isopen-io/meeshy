/**
 * Quel réglage de RÉCEPTION gouverne un type de notification — extrait de
 * `NotificationService.ts` (hors budget de taille) pour qu'un type neuf
 * s'y ajoute sans grossir le service (#8285).
 *
 * Les réglages postérieurs au document historique (`postLikeEnabled`,
 * `contactActivityEnabled`…) se lisent avec `?? true` : un document écrit
 * avant leur naissance ne les porte pas, et l'absence vaut « reçu ».
 */

import type { NotificationType } from '@meeshy/shared/types/notification';
import type { NotificationPreference } from '@meeshy/shared/types/preferences';

export function isNotificationTypeEnabledByPreference(
  prefs: NotificationPreference,
  type: NotificationType
): boolean {
  switch (type) {
    case 'new_message':       return prefs.newMessageEnabled;
    case 'missed_call':       return prefs.missedCallEnabled;
    case 'voicemail':         return prefs.voicemailEnabled ?? true;
    case 'system':            return prefs.systemEnabled;
    case 'user_mentioned':
    case 'mention':           return prefs.mentionEnabled;
    case 'message_reaction':
    case 'reaction':          return prefs.reactionEnabled;
    case 'contact_request':
    case 'contact_accepted':
    case 'friend_request':
    case 'friend_accepted':
    case 'contact_joined':
    case 'relation_acquaintance': return prefs.contactRequestEnabled;
    case 'contact_recently_active': return prefs.contactActivityEnabled ?? true;
    case 'device_battery':
    case 'device_battery_ask': return prefs.deviceBatteryEnabled ?? true;
    case 'device_unreachable': return prefs.deviceUnreachableEnabled ?? true;
    case 'location_share_started':
    case 'location_share_requested':
    case 'location_ask':
    case 'location_ask_answered': return prefs.locationShareEnabled ?? true;
    case 'blood_proximity':   return prefs.bloodProximityEnabled ?? true;
    case 'wellbeing_ask':
    case 'wellbeing_answered': return prefs.bringEnabled ?? true;
    case 'game_duo_invited':
    case 'game_duo_accepted':
    case 'game_league_result':
    case 'game_season_step':
    case 'game_mission_window':
    case 'game_flame_evening':
    // Les exploits du Jeu — rang, palier de Flamme, haut fait — sont du Jeu :
    // « Jeu » coupé ne reçoit rien (décision porteur 2026-11-10, #17368).
    case 'level_up':
    case 'streak_milestone':
    case 'achievement_unlocked': return prefs.gameEnabled ?? true;
    case 'game_photo_moment':   return (prefs.gameEnabled ?? true) && (prefs.gamePhotoEnabled ?? true);
    case 'member_joined':     return prefs.memberJoinedEnabled;
    case 'message_reply':
    case 'reply':             return prefs.replyEnabled;
    case 'translation_ready': return true; // toujours activé
    case 'post_like':         return prefs.postLikeEnabled ?? true;
    case 'post_comment':      return prefs.postCommentEnabled ?? true;
    case 'post_repost':       return prefs.postRepostEnabled ?? true;
    case 'story_reaction':    return prefs.storyReactionEnabled ?? true;
    case 'status_reaction':   return prefs.storyReactionEnabled ?? true;
    case 'comment_like':
    case 'comment_reaction':  return prefs.commentLikeEnabled ?? true;
    case 'comment_reply':     return prefs.commentReplyEnabled ?? true;
    case 'story_new_comment':
    case 'friend_story_comment':
    case 'story_thread_reply': return prefs.postCommentEnabled ?? true;
    case 'friend_new_post':
    case 'friend_new_story':
    case 'friend_new_mood':
    case 'friend_content_reaction':
    case 'friend_content_share':
    case 'friend_content_repost':
    case 'friend_content_quote': return prefs.friendContentEnabled ?? true;
    case 'new_conversation_direct':
    case 'new_conversation_group':
    case 'new_conversation':
    case 'added_to_conversation':
    case 'removed_from_conversation': return prefs.conversationEnabled;
    case 'community_invite':      return prefs.groupInviteEnabled;
    case 'member_removed':
    case 'member_left':
    case 'member_promoted':
    case 'member_demoted':
    case 'member_role_changed':   return prefs.memberLeftEnabled;
    case 'password_changed':
    case 'two_factor_enabled':
    case 'two_factor_disabled':
    case 'login_new_device':      return true; // sécurité = toujours actif
    case 'content_removed':       return true; // retrait par la modération : l'auteur sait pourquoi (#11149)
    default:                  return true;
  }
}
