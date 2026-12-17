# Plan : l'agent Meeshy, un compte IA qui répond à chacun et anime les salons

Statut : conception validée par le porteur le 2026-12-17. **Plan NON lancé** : aucun code avant son feu vert.
Conception : `docs/superpowers/specs/2026-12-17-agent-meeshy-conception.md`. Milestone GitHub n° 364, issues #24282 à #24286.

## Décisions du porteur (elles priment sur la conception)
- Les 13-17 ans ont accès à l'agent en privé, comme les autres.
- Les anciens messages générés sont étiquetés « généré par IA ».
- L'ancien agent reste coupé en production.

## Lot 1 : l'imitation devient impossible (#24282)
- `agent-response-bridge.ts` et `handleAgentReaction` (`MeeshySocketIOManager.ts`) refusent tout auteur autre que le compte officiel. Tant que ce compte n'existe pas, tout est refusé.
- `redis-delivery-queue.ts` relit l'interrupteur avant chaque envoi ; la passerelle et `server.ts` de l'agent ne copient plus rien quand il est coupé.
- Étiquette « généré par IA » sur iOS, web et Android pour tout message `messageSource: 'agent'`. Les anciens messages portent déjà cette marque : aucune écriture en base.

## Lot 2 : le compte et l'animateur (#24283)
- Préalable : confidentialité, CGU, fiches Apple et Google, contrat du fournisseur (#9925), revue `conformite-juridique`, mineurs compris.
- Compte `meeshy_ia`, rôle `AGENT`, semé sur le modèle de `services/world`, pseudo réservé, aucune connexion possible.
- La passerelle fournit les messages récents de World et Global, auteurs masqués ; l'agent ne lit plus la base.
- Sujets, relance et silence selon la conception ; sujets filtrés pour les 13-17 ans ; réponse humaine mesurée (#6200).
- Retrait du profilage, des rôles empruntés et de leurs écrans. Purge des données en base : feu vert séparé, après sauvegarde.

## Lot 3 : la conversation privée (#24284)
- Contact de tous par règle calculée, hors amis, audiences, cercles et Jeu ; conversation créée sans notification.
- Accord par `/me/consents`, servi à côté comme `gameConsents` pour les anciens iOS.
- Masquage des identités, réglages, 30 questions par jour, un seul fournisseur, « Oublier » qui supprime vraiment.
- Mineurs : mêmes fonctions, consigne adaptée à l'âge, sujets sensibles orientés vers une aide humaine.

## Lot 4 : les questions sur ses données (#24285)
- Catalogue fermé ; la passerelle calcule et rédige. Agrégat par lecteur, 90 jours par défaut, sans stickers ni salons publics.
- Témoin décisif : rien de ce qui est trouvé (nom, identifiant, chiffre) n'apparaît dans la requête envoyée au fournisseur.
- Temps de réponse mesuré avant livraison.

## Lot 5 : les boutons (#24286)
- Contrat partagé, hissé comme `stickerFromMetadata` sur chacun de ses chemins de lecture ; cible posée par la passerelle.
- Rendu iOS, web et Android ; un ancien client lit un texte complet.

## Ordre et preuves
- 1, puis 2, puis 3, puis 4 et 5 en parallèle. Chaque lot : tests d'abord, staging, recette, puis production.
- `auditeur-adversarial` relit les lots 1, 3 et 4 avant fusion.
- Retour arrière : l'interrupteur global coupe l'agent à tout moment.

## À revoir au lancement
- L'échéance du milestone (30 janvier 2027), fixée avant la mise en attente.
