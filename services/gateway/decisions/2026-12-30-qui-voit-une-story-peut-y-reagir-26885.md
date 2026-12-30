## Qui voit une story peut y réagir, avec l'emoji de son choix (#26885)

**Contexte.** Une story « Amis » est montrée aux amis et aux contacts de conversation directe, mais réagir était réservé aux amis acceptés (décision du 2026-07-08). Les trois applications proposent le cœur à toute personne qui voit la story : la réaction d'un contact direct était refusée après avoir été affichée.

**Décision** (porteur, 2026-12-30). « Tout le monde peut réagir, avec l'emoji qu'il faut. » `resolveReactionTarget` (`services/posts/postVisibility.ts`) est la seule porte de la pose et du retrait, en REST et en temps réel : la règle d'interaction d'abord, puis, pour une STORY, le verdict de lecture. Une publication partagée en story se touche par la story qui la montre.

**Inchangé.** Commenter une story et réagir à une publication, un réel ou une humeur gardent les amis stricts. Blocage, exclusion nommée, liste restreinte et archive privée ferment la réaction comme ils ferment la lecture. Le refus reste indistinct d'une publication absente.

**Compatibilité.** Aucun champ ni statut ne change ; une application déjà installée voit simplement sa réaction acceptée.
