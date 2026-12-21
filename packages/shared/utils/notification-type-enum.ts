/**
 * L'énumération des types de notification — extraite de `validation.ts`
 * (hors budget de taille) pour qu'un type s'ajoute sans grossir ce fichier
 * (#8285). `validation.ts` la ré-exporte : l'adresse publique ne change pas.
 */

import { z } from 'zod';

/**
 * Types de notification
 * Valeurs complètes pour toutes les fonctionnalités du site
 *
 * Catégories:
 * - Messages: notifications liées aux messages
 * - Conversations: création, invitation, modifications
 * - Membres: rejoindre, quitter, promotions
 * - Contacts: demandes d'amis, acceptations
 * - Interactions: mentions, réactions
 * - Appels: manqués, entrants, terminés
 * - Traduction: transcriptions, traductions audio
 * - Sécurité: connexions, changements de mot de passe
 * - Modération: signalements, contenus supprimés
 * - Système: maintenance, annonces
 */
export const notificationTypeEnum = z.enum([
  // ===== MESSAGE EVENTS =====
  'new_message',           // Nouveau message reçu
  'message_reply',         // Réponse à votre message
  'message_edited',        // Message modifié
  'message_deleted',       // Message supprimé
  'message_pinned',        // Message épinglé
  'message_unpinned',      // Message désépinglé
  'message_forwarded',     // Message transféré

  // ===== CONVERSATION EVENTS =====
  'new_conversation',          // Nouvelle conversation (générique)
  'new_conversation_direct',   // Nouvelle conversation directe
  'new_conversation_group',    // Invitation à un groupe
  'conversation_archived',     // Conversation archivée
  'conversation_unarchived',   // Conversation désarchivée
  'conversation_deleted',      // Conversation supprimée
  'conversation_settings_changed', // Paramètres de conversation modifiés
  'added_to_conversation',     // Ajouté à une conversation
  'removed_from_conversation', // Retiré d'une conversation
  'conversation_encryption_enabled', // Chiffrement E2EE activé

  // ===== MEMBER/GROUP EVENTS =====
  'member_joined',        // Nouveau membre dans le groupe
  'member_left',          // Membre a quitté le groupe
  'member_removed',       // Membre retiré du groupe
  'member_promoted',      // Membre promu (admin/modérateur)
  'member_demoted',       // Membre rétrogradé
  'member_role_changed',  // Rôle de membre modifié

  // ===== CONTACT/FRIEND EVENTS =====
  'contact_request',      // Demande de contact reçue
  'contact_accepted',     // Demande de contact acceptée
  'contact_rejected',     // Demande de contact refusée
  'contact_blocked',      // Contact bloqué
  'contact_unblocked',    // Contact débloqué
  'friend_request',       // Alias pour contact_request
  'friend_accepted',      // Alias pour contact_accepted
  'contact_joined',       // Un contact du carnet a rejoint Meeshy (#8105)
  'contact_recently_active', // Un ami ou contact du carnet est revenu sur Meeshy (#8285)
  'relation_acquaintance', // La Connaissance est née toute seule entre deux personnes qui échangent (#13932)
  'device_battery',       // La batterie d'un Proche ou d'un Sang l'empêchera bientôt de répondre (#14147)
  'device_battery_ask',   // « Tu as la charge ? » : Oui / Non envoie mon niveau une fois
  'device_unreachable',   // Le téléphone d'un Proche ou d'un Sang est injoignable, ou répond de nouveau (#18737)
  'wellness_check',       // « Tout va bien ? » : mon téléphone est resté inactif au-delà de mon délai (#18738)
  'inactivity_alert',     // Un Sang n'a pas répondu à « Tout va bien ? », ou vient de répondre (#18738)
  'location_share_started',   // Un lien me partage sa position et m'en prévient (#19204)
  'location_share_requested', // Un destinataire demande de prolonger ou de refaire mon partage (#19204)
  'location_ask',             // « Tu es où ? » : un ami demande ma position, Oui l'envoie une fois (#23174)
  'location_ask_answered',    // La réponse à « Tu es où ? », au demandeur (#23174)
  'wellbeing_ask',            // « Tu vas bien ? » : un ami demande, « Je vais bien » répond (#25268)
  'wellbeing_answered',       // « Je vais bien », au demandeur ou à qui a sonné un Bring arrêté (#25268)
  'call_ask',                 // « Dispo pour un appel ? » : Oui, Appeler ou Pas maintenant (#25268)
  'call_ask_answered',        // La réponse à « Dispo pour un appel ? », au demandeur (#25268)
  'blood_proximity',          // Un Sang s'approche : son nom et une distance arrondie, jamais une coordonnée (#20540)

  // ===== INTERACTION EVENTS =====
  'user_mentioned',       // Mentionné dans un message (@username)
  'mention',              // Alias pour user_mentioned
  'message_reaction',     // Réaction emoji à votre message
  'reaction',             // Alias pour message_reaction

  // ===== CALL EVENTS =====
  'missed_call',          // Appel manqué
  'voicemail',            // Message laissé après un appel manqué (#21180)
  'incoming_call',        // Appel entrant
  'call_ended',           // Appel terminé
  'call_declined',        // Appel refusé
  'call_recording_ready', // Enregistrement d'appel disponible

  // ===== TRANSLATION/AUDIO EVENTS =====
  'translation_completed',    // Traduction terminée
  'translation_failed',       // Échec de traduction
  'transcription_completed',  // Transcription audio terminée
  'transcription_failed',     // Échec de transcription
  'voice_clone_ready',        // Modèle vocal prêt
  'voice_clone_failed',       // Échec du clonage vocal
  'audio_message_translated', // Message audio traduit

  // ===== SECURITY/ACCOUNT EVENTS =====
  'login_new_device',         // Connexion depuis un nouvel appareil
  'login_suspicious',         // Activité de connexion suspecte
  'password_changed',         // Mot de passe modifié
  'password_reset_requested', // Demande de réinitialisation
  'email_verified',           // Email vérifié
  'phone_verified',           // Téléphone vérifié
  'two_factor_enabled',       // 2FA activé
  'two_factor_disabled',      // 2FA désactivé
  'session_expired',          // Session expirée
  'account_locked',           // Compte verrouillé
  'account_unlocked',         // Compte déverrouillé

  // ===== MODERATION EVENTS =====
  'content_flagged',          // Contenu signalé
  'content_removed',          // Contenu supprimé par modération
  'report_submitted',         // Signalement envoyé
  'report_resolved',          // Signalement traité
  'warning_received',         // Avertissement reçu

  // ===== FILE/ATTACHMENT EVENTS =====
  'file_shared',              // Fichier partagé avec vous
  'file_upload_completed',    // Upload de fichier terminé
  'file_upload_failed',       // Échec d'upload
  'file_scan_completed',      // Scan antivirus terminé

  // ===== COMMUNITY EVENTS =====
  'community_invite',         // Invitation à une communauté
  'community_joined',         // Rejoint une communauté
  'community_left',           // Quitté une communauté
  'community_announcement',   // Annonce de communauté
  'community_role_changed',   // Rôle changé dans la communauté

  // ===== SYSTEM EVENTS =====
  'system',                   // Notification système générique
  'maintenance',              // Maintenance planifiée
  'update_available',         // Mise à jour disponible
  'feature_announcement',     // Nouvelle fonctionnalité
  'terms_updated',            // Conditions d'utilisation mises à jour
  'privacy_updated',          // Politique de confidentialité mise à jour

  // ===== ENGAGEMENT/GAMIFICATION =====
  'achievement_unlocked',     // Succès débloqué
  'streak_milestone',         // Jalon de streak atteint
  'level_up',                 // Niveau augmenté
  'badge_earned',             // Badge gagné

  // ===== JEU MEESHY (#9490) =====
  'game_duo_invited',         // Un ami t'invite à la mission en duo
  'game_duo_accepted',        // Ton ami a accepté la mission en duo
  'game_league_result',       // Résultat de ta semaine de ligue
  'game_season_step',         // Étape de saison atteinte
  'game_mission_window',      // La mission personnelle du jour commence (plage horaire)
  'game_photo_moment',        // Des étapes franchies app fermée peuvent rejoindre le carnet (#10175)
  'game_flame_evening',       // Le rappel du soir d'une Flamme de 3 jours ou plus sans geste du jour (#20612)

  // ===== PAYMENT/SUBSCRIPTION (future) =====
  'subscription_expiring',    // Abonnement expire bientôt
  'subscription_renewed',     // Abonnement renouvelé
  'payment_received',         // Paiement reçu
  'payment_failed',           // Échec de paiement
]);
