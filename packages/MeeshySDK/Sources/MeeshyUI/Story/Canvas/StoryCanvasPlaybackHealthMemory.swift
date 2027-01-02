import QuartzCore

/// La mémoire de la sonde de santé d'une session de lecture. Une nouvelle
/// session repart d'une valeur neuve (`resetPlaybackHealthState()`).
struct StoryCanvasPlaybackHealthMemory {

    /// Dernière valeur émise via `onPlaybackProgressing` — emit-on-change only.
    /// Démarre à `true` : une slide commence « progressante » (non gatée).
    var lastProgressingEmitted: Bool = true

    /// Timestamp `CADisplayLink` du début du dernier épisode CONTINU de
    /// non-lecture. `nil` tant que la lecture est saine. Alimente le watchdog.
    var stallSince: CFTimeInterval?

    /// C-DIR3 — début de l'épisode continu où le player primaire est `.paused`
    /// alors que toutes les portes disent « joue ». Alimente le self-heal
    /// (`StoryPlaybackHealth.shouldKickPlayback`). `nil` hors épisode.
    var pausedProbeSince: CFTimeInterval?
    /// Kicks de self-heal déjà délivrés pour la session de lecture courante
    /// (reset par `resetPlaybackHealthState`). Borné par `maxPlaybackKicks`.
    var selfHealKicks: Int = 0
}
