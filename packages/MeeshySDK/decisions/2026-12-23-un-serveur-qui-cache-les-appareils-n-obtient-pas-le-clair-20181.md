## 2026-12-23 : Un serveur qui cache les appareils d'un contact n'obtient pas le clair (#20181, #26121, #26120)

**Statut** : accepté. Décision du porteur sur #20181 : « Resserrer ».

### Modèle de menace

Serveur compromis ACTIF : il choisit ce que l'annuaire liste, et il peut faire vider le coffre d'un appareil
(`E2EE_DEVICE_NOT_BOUND`, puis `E2EE_IDENTITY_REVOKED`, puis `reset()`).

### Décision

1. **« Déjà connu » ferme la redirection automatique.** Un contact est connu si l'annuaire liste un appareil, si le
   coffre tient une session ou une identité, ou si le registre durable le retient. L'envoi est alors refusé
   (`recipientDevicesUnreachable`) et « Écrire sans chiffrement » reste offert, sur un geste. Seul un contact qui n'a
   jamais eu d'appareil garde la redirection automatique.
2. **Le registre vit HORS du coffre, par compte, et n'a pas d'oubli.** `E2EEKnownPeersDefaults` (groupe d'apps) sur iOS,
   `SharedPrefsKnownPeers` sur Android, `localStorage` sur le web. `reset()` y verse d'abord ce que le coffre savait. Il
   ne sait que fermer. Il ne range que des identifiants de comptes, ni contenu ni clé.
3. **L'accusé de lecture d'une conversation chiffrée ne nomme aucune langue**, ni à la mise en file ni au départ : une
   ligne mise en file par une version antérieure la porte encore.
4. **La story à laquelle on répond voyage dans `E2EEContent.storyReplyTo`, et reste en clair pendant la transition.**
   Champ additif, `v` reste 1, lu tolérant ; à la lecture, la cible scellée l'emporte sur celle que le serveur annonce.
   iOS et Android la lisent (vecteurs `story-reply` et `story-target-of-another-type`). iOS écrit AUSSI `storyReplyToId`
   en clair : une première version le retirait aussitôt, et un iPhone antérieur comme Android auraient perdu la citation
   sans le dire. C'est une bascule sèche, que #9223 interdit. Le champ en clair se retire dans un lot séparé, quand la
   version minimale servie lit la forme scellée. D'ici là, #26120 n'est pas soldée côté iOS : le serveur apprend encore
   qu'un message répond à CETTE story, comme avant ce lot.

### Conséquences

- Un contact qui a réellement retiré tous ses appareils ne reçoit plus de repli silencieux : l'auteur choisit.
- Le serveur ne sert plus l'aperçu de la story citée (`postReplyTo`) sur un message chiffré : la citation s'ouvre par son
  identifiant, sans vignette. Le web ne déchiffre rien et garde le message scellé ; il lit toujours le champ en clair.
- Limite : une installation NEUVE, sans registre ni coffre, dont le serveur cache le contact dès le premier envoi, ne
  sait rien de lui. Sur le web, un message chiffré du contact dans le fil alimente le registre ; sur iOS et Android, non.
- Limite : le registre n'est pas effacé au retrait du compte de l'appareil.
