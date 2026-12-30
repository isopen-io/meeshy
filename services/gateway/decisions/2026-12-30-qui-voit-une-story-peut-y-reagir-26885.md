## Qui voit une story peut y réagir, avec l'emoji de son choix (#26885)

**Contexte.** Une story « Amis » est montrée aux amis et aux contacts de conversation directe, mais réagir était réservé aux amis acceptés (décision du 2026-07-08). Les trois applications proposent le cœur à toute personne qui voit la story : la réaction d'un contact direct était refusée après avoir été affichée.

**Décision** (porteur, 2026-12-30). « Tout le monde peut réagir, avec l'emoji qu'il faut. » En REST et en temps réel, `services/posts/postVisibility.ts` tient les deux portes.
- **Poser** : `resolveReactionTarget`. La règle d'interaction d'abord, puis, pour une STORY, celle de la salle : lire, et que la story ne soit pas expirée, sauf à la une.
- **Retirer** : `resolveOwnReactionTarget`. Ce qui permet de poser, ou avoir posé cet emoji : un lien rompu depuis n'enferme jamais une réaction chez l'autre, et un retrait qui ne retire rien ne rend rien.
- Une publication que son auteur partage en story se touche par cette story. Celle d'un autre garde sa règle : publique, elle s'ouvre ; réservée à des amis, non.
- Un contact est une conversation que l'auteur a acceptée : une demande de message en attente n'en est pas un. Être nommé dans la story suffit.
- Une réaction gardée hors ligne et rejouée après l'échéance suit la règle du moment : un contact direct est refusé.

**Inchangé.** Commenter une story et réagir à une publication, un réel ou une humeur gardent les amis stricts. Ce qui ferme la lecture ferme la réaction. Le refus reste indistinct d'une publication absente.

**Compatibilité.** Aucun champ ni statut ne change ; une application déjà installée voit simplement sa réaction acceptée.
