# Ranger un chat dans le Kernel demande d'abord son code (#26897)

**Date** : 2026-12-30. **Décision du porteur** : « Normalement en rangeant un chat dans le kernel où on entre le code du chat d'abord ».

## Le constat

Rangé dans le Kernel, un chat protégé ne demande plus son propre code : celui du Kernel suffit. Qui tenait le téléphone déverrouillé et connaissait le code du Kernel, sans connaître celui du chat, pouvait donc ranger ce chat puis le lire.

## La règle

- Le geste « Kernel » demande le code du chat. Juste, le chat est rangé et garde son code pour le jour où il en sort. Faux, rien ne bouge, et l'essai compte comme tout autre échec : il fait attendre.
- Un chat déjà ouvert pendant la session redemande son code : `ConversationUnlockSession` ouvre un fil, elle ne range pas.
- Sans Kernel sur l'appareil, le geste mène à sa création sans demander de code. Un serveur qui ne répond pas ne range rien.
- Sortir un chat du Kernel ne demande rien de plus : le Kernel est déjà ouvert, et le chat redevient protégé.

## Où elle vit

`ConversationListShelves.requestKernel` (le geste), `LockPinMode.MOVE_TO_KERNEL` et `LockPinEffect.MoveToKernel` (la feuille et sa preuve), `ConversationListShelves.moveToKernel` (le rangement).
