## 2026-12-28 : En plein écran, un vocal terminé s'arrête ; « Lecture automatique » le fait passer au suivant (#26782)

**Statut** : adoptée (iOS, web, Android) · **Issue** : #26782 (directive porteur) · **Remplace** : #10383 sur la seule fin d'un vocal en plein écran

### Décision

- **L'interrupteur « Lecture automatique » décide seul de ce qui suit la fin d'un vocal**, tant que le plein écran est ouvert. Désactivé, son défaut : la lecture s'arrête et la page garde son bouton Lecture. Activé : le vocal suivant joue et la page le suit. Le dernier s'arrête toujours.
- **La file reste entière.** Un « suivant » demandé (carte de l'écran verrouillé, casque) avance même interrupteur éteint : la règle se pose sur la fin naturelle d'une piste (`AudioTrackEndDeciding`, `AudioTrackEndRule` sur Android), jamais sur la file.
- **Le fil et le mini-lecteur ne changent pas** (#14899). Le plein écran pose sa règle en s'ouvrant et la retire en se fermant ; la conversation reprend alors sa file de vocaux non écoutés.
- **Un vocal éphémère, à vue unique ou flouté ne part jamais seul.** L'enchaînement le saute ; rejoint d'un balayage, il attend son bouton. Un vocal seulement chiffré n'est pas visé sur iOS et le web : dans une conversation chiffrée ils le sont tous. Sur Android, un vocal protégé n'a pas de page plein écran.
- **Le choix se retient sur l'appareil, par compte.**
- **Sans autre vocal, pas d'interrupteur** : il n'aurait aucun effet.

### Écarté

- Vider la file quand l'interrupteur est éteint : le « suivant » de l'écran verrouillé disparaîtrait avec elle.
- Un réglage dans les préférences : le choix se fait là où il s'entend.
