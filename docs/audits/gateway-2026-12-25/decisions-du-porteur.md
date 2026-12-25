# Ce que le porteur doit trancher

Le code livré ne dépend d'aucune de ces réponses : il fonctionne avant comme après. Chaque ligne dit ce que je recommande et ce que coûte l'attente.

## 1. Données : à jouer sur staging, puis en production avec feu vert

Règle du dépôt (#9223) : staging d'abord, sauvegarde vérifiée, puis accord écrit pour la production. **Rien n'a été exécuté, ni sur staging ni en production.** Chaque script se joue d'abord avec `DRY_RUN=1`, qui compte sans écrire.

| Script (`packages/shared/prisma/migrations/`) | Effet | Recommandation | Si l'on attend |
|---|---|---|---|
| `2026-12-26-hot-read-indexes.mongodb.js` | crée 13 index, ne touche aucune donnée | **oui, en premier** | ouvrir une conversation ou le fil continue de trier toute la collection |
| `2026-12-25-reaction-counters-repair.mongodb.js` | recompte les réactions | oui, après le déploiement du correctif | des compteurs déjà faux le restent |
| `2026-12-25-comment-counts-repair.mongodb.js` | recompte les commentaires | oui, après le déploiement du correctif | idem, parfois sous zéro |

Le déploiement ne joue pas ces scripts : ce ne sont pas des migrations nommées (`services/gateway/src/migrations/named/registry.ts`). Il faut les lancer à la main.

Le Kernel (#26450) apporte deux collections neuves, `KernelErasureNotice` et `KernelRefusedFile` : créer leurs trois index en staging, puis en production au moment de sa promotion.

**Pourquoi après le déploiement :** l'ancien code continuerait de fausser les nombres pendant qu'on les répare.

## 2. Produit

| Question | Recommandation | Raison |
|---|---|---|
| Un index manquant doit-il bloquer le démarrage en production ? | non : le signaler dans le journal et dans l'état de santé | une lenteur est moins grave qu'un arrêt |
| `GET /sync` sert des collections (`messages`, `reactions`, `participants`) sans appelant trouvé dans les trois clients | mesurer l'usage 30 jours, puis retirer | un ancien client publié peut encore les lire |
| Le vocal d'un invité sans compte doit-il être transcrit ? | décider, puis l'écrire dans une issue `décision-produit` | l'invité n'a pas d'écran où donner son accord |
| L'agent conversationnel peut-il lire les messages éphémères, à vue unique et floutés ? | non par défaut | ces messages promettent de ne pas être relus ; aujourd'hui le code ne tranche pas |

## 3. Architecture

| Question | Recommandation | Raison |
|---|---|---|
| Lancer les cinq redécoupages (`architecture-cible.md`, § 3) | un par un, dans l'ordre du § 5 | chacun est livrable seul et se retire seul |
| Protocole de chiffrement maison sans appelant (3 230 lignes) | avis de l'agent `crypto-e2ee`, puis retrait | du code cryptographique mort se lit comme une protection active |
