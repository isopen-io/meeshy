# 2026-11-28 — Un compteur de non-lus qui n'a pas pu être calculé se TAIT (#20825)

**Date** : 2026-11-28 · **Branche** : `claude/unread-ignorance-20825` · **Issue** : #20825

Squelette poussé avant la première ligne de logique (doctrine « la branche
poussée tôt ») : ce lot écrit dans `services/unreadCountsCore.ts`,
`services/unreadCountOfParticipant.ts`, `socketio/emitUnreadCountsToRecipients.ts`,
`socketio/broadcastReadStatus.ts` et `socketio/MeeshySocketIOManager.ts`.
