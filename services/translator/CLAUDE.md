# services/translator - FastAPI ML Service

> ## ⛔ Aucune feature sans issue — règle de démarrage (directive 2026-08-26)
> **Avant d'écrire la première ligne d'une feature, d'une amélioration ou d'un correctif non trivial**, ouvrir (ou retrouver) son **issue** dans `isopen-io/meeshy`, la placer dans un **milestone précis** (nommé par le résultat attendu, avec échéance) et l'inscrire au projet « Meeshy — pilotage » (https://github.com/orgs/isopen-io/projects/1) avec `Status = In Progress`. Le commit qui livre la ferme (`Closes #n`) avec sa preuve (gate, mesure, PR). **Une tâche sans issue n'existe pas ; un travail sans milestone n'est pas planifié.** Ce qu'on découvre en chemin (dette, dimension non mûre, suivi) devient une issue à son tour — jamais une ligne dans un fichier ou une page. Détail : § « Pilotage du développement » du `CLAUDE.md` racine.

## Tech Stack
- FastAPI + Uvicorn (async Python)
- PyTorch 2.2+ (CPU default, GPU optional)
- ZeroMQ (PULL/PUB communication with gateway)
- Faster-Whisper (STT), NLLB-200 (translation)
- Chatterbox TTS 0.1.6 (text-to-speech, Apache 2.0)
- Redis (cache) + MongoDB (database)
- Package manager: `uv` (ultra-fast)
- Python 3.11+

## Project Structure
```
src/
├── main.py                          → MeeshyTranslationServer orchestrator
├── config/
│   └── settings.py                  → Centralized config (~50 env vars)
├── api/
│   ├── translation_api.py           → FastAPI app factory
│   ├── health.py                    → Health checks (health, ready, live)
│   ├── audio_api.py                 → Audio endpoints
│   └── voice_api.py                 → Voice API (20+ endpoints)
├── services/
│   ├── zmq_server_core.py           → Main ZMQ orchestrator
│   ├── zmq_pool/                    → Worker pool architecture
│   │   ├── zmq_pool_manager.py      → Facade orchestrator
│   │   ├── worker_pool.py           → Worker scaling
│   │   ├── connection_manager.py    → Queue/priority
│   │   └── translation_processor.py → Execution
│   ├── zmq_translation_handler.py   → Text translation
│   ├── zmq_audio_handler.py         → Multipart audio
│   ├── zmq_transcription_handler.py → STT
│   ├── translation_ml/              → ML modules
│   │   ├── model_loader.py
│   │   ├── translator_engine.py
│   │   └── translation_cache.py
│   ├── tts/                         → Multi-model TTS
│   │   ├── tts_service.py           → Orchestrator (singleton)
│   │   ├── language_router.py       → Auto-select backend
│   │   └── backends/                → Chatterbox, Higgs, XTTS, MMS, VITS
│   ├── audio_pipeline/              → End-to-end pipeline
│   │   ├── audio_message_pipeline.py
│   │   ├── transcription_stage.py
│   │   └── translation_stage.py
│   ├── voice_clone/                 → OpenVoice V2
│   └── redis_service.py             → Cache with memory fallback
└── tests/
```

## ZMQ Architecture
- **PULL** on port 5555: Receives from Gateway (Gateway PUSH → Translator PULL)
- **PUB** on port 5558: Publishes results (Translator PUB → Gateway SUB)

### Message Types
1. **Text Translation**: JSON `{messageId, text, sourceLanguage, targetLanguage}`
2. **Audio**: Multipart - Frame 1 = JSON, Frames 2+ = binary audio
3. **Transcription**: STT-only processing
4. **Voice**: Voice profile creation/updating

**Un chemin de fichier reçu par ZMQ (`audioPath`, `audioPath_1/_2`) n'est lu que via `utils/audio_path_guard.py`** (#18628) : le PULL n'est pas authentifié, donc un chemin hors des racines `TRANSLATOR_AUDIO_PATH_ROOTS` (défaut : la seule racine d'uploads `UPLOAD_PATH`/`/app/uploads`, jamais `/tmp`, où vit l'audio en cours d'autrui ; entrées relatives ou `/` ignorées) est refusé en `AUDIO_PATH_REJECTED`, sans jamais journaliser le chemin.

**Une URL reçue par ZMQ (`audioUrl`) n'est téléchargée que via `utils/audio_url_guard.py`** (#18666) : `https` seul, sans identifiants, port absent ou 443, hôte en comparaison exacte dans `TRANSLATOR_AUDIO_URL_ALLOWED_HOSTS` (virgules ; VIDE par défaut ⇒ tout refusé, la passerelle n'en envoie aucune), et toutes les adresses résolues globales. La résolution vérifiée est celle du connecteur aiohttp (`VerifiedAudioHostResolver`, pas de DNS rebinding) et aucune redirection n'est suivie. Refus `AudioUrlRejected` (raison fixe) : `_download_from_url` rend `None` et ne journalise jamais l'URL, au plus l'hôte autorisé.

**Une `webhookUrl` de job de traduction vocale ne part que via `services/job_webhook.py`** (#18772) : même garde et même résolveur vérifié que l'`audioUrl`, sous `WEBHOOK_URL_POLICY` — liste DÉDIÉE `TRANSLATOR_WEBHOOK_ALLOWED_HOSTS` (VIDE par défaut ⇒ aucun webhook ; un hôte audio n'est pas un hôte webhook). Une URL refusée est oubliée à la soumission (`admitted_webhook_url` → `None`, la traduction continue, résultat par polling), l'envoi la re-vérifie, sans redirection (un 3xx est un échec) ni proxy de l'environnement (`trust_env=False`). Journal : raison fixe, statut HTTP ou type d'exception — jamais l'URL ni l'hôte ; la charge envoyée au tiers ne recopie pas `webhook_url`.

**Un identifiant qui nomme le cache vocal (dossier `voice_cache_dir / id`, fichier, clé Redis `voice:profile:{id}`) passe par `utils/voice_cache_guard.py`** (#18695) : seule la forme `[A-Za-z0-9_-]{1,64}` est admise, et le dossier rendu doit être, liens résolus, un enfant direct de la racine. Refus `VoiceCacheIdRejected` (raison fixe, jamais l'identifiant) : le pipeline audio saute alors le clonage sans tomber, les API HTTP répondent 400 « Invalid user identifier ».

**GET `/v1/audio/{filename}` sert un DESCRIPTEUR, jamais un chemin rouvert** (#21461, #21468) : `utils/audio_file_guard.py::find_served_audio_file` admet la forme `[A-Za-z0-9][A-Za-z0-9._-]{0,254}`, puis, racine par racine (`OUTPUT_DIR/translated` puis `OUTPUT_DIR`), ouvre le nom UNE fois relativement à un descripteur `O_DIRECTORY` de la racine, en `O_NOFOLLOW | O_NONBLOCK`, et ne garde que ce que `fstat` dit fichier ordinaire à lien unique (`S_ISREG`, `st_nlink == 1`). `utils/served_audio_response.py::ServedAudioResponse` lit CE descripteur, borné au `st_size` de l'admission (un fichier qui grandit n'envoie que ses `size` premiers octets, un fichier qui rétrécit s'arrête à sa fin — #21535), et le ferme UNE fois : à la fin de la réponse, client coupé compris, ou au ramassage d'une réponse jamais appelée (`weakref.finalize`, qui ne referme jamais un numéro réattribué). Lien symbolique (même interne), lien dur, FIFO, dossier, plateforme sans `O_NOFOLLOW`/`O_DIRECTORY`/`dir_fd` ⇒ le même `404 {"detail":"Audio file not found"}` qu'un fichier absent. Pas de `Range` : aucun appelant de cette route dans le dépôt.

**Les routeurs HTTP `voice_api` (`/api/v1/voice…`, `/api/v1/admin…`, `/api/v1/health`), `audio_api` (`/v1/audio…`, `/v1/tts`, `/v1/register-voice`, `/v1/voice-message`) et `tts_models_api` (`/v1/tts/models…`, `/v1/tts/stats`) exigent un jeton de service** (#18728) : une seule dépendance, `api/service_auth.py::require_service_token`, posée au niveau du ROUTEUR (`APIRouter(dependencies=[…])`), si bien qu'une route ajoutée ne peut pas l'oublier. Le jeton se présente dans `X-Service-Token`, comparé par `hmac.compare_digest` à `TRANSLATOR_SERVICE_TOKEN` lu à chaque requête ; jamais dans `Authorization`, où `voice_api.get_user_id` lit l'identité de l'appelant (y loger le secret en ferait dériver des identifiants). **Cette identité n'est PAS vérifiée** (`"user_" + Authorization[-8:]`) : tout détenteur du jeton peut parler au nom de n'importe quel utilisateur, d'où le retrait de ces routes à zéro usage (#21140). Les routes `/debug/cache` et `/debug/clear-cache` de `translation_api` sont gardées de même, par un `APIRouter(prefix="/debug")` à dépendance de routeur (#21138). **Le jeton serveur fait au moins 32 caractères et n'est entouré d'aucun espace** (`value == value.strip()`, #21141 : un `\n` final hérité d'un fichier de secret ne se tolère pas, il se refuse) ; sinon toutes ces routes répondent 401, et `TranslationAPI` journalise au démarrage un WARNING qui dit la raison (absent, trop court, espaces) sans la valeur. Générer : `openssl rand -hex 32`. Fail-closed : variable absente, trop courte ou entourée d'espaces, en-tête absent, vide ou différent ⇒ `401 {"detail":"Unauthorized"}` identique, sans journaliser la valeur. Hors garde : `/translate`, `/translate/batch`, `/detect-language`, `/health`, `/ready`, `/live`, `/metrics` et le ZMQ. Aucun client du dépôt n'appelle ces routeurs.

## Audio Pipeline (3 stages)
```
Audio → Transcription (Faster-Whisper) → Translation (NLLB) → TTS (Chatterbox)
```

### TTS Backends (auto-selected by language)
| Backend | License | Best For |
|---------|---------|----------|
| Chatterbox | Apache 2.0 | Default, fast, commercial |
| Higgs Audio V2 | Limited | State-of-the-art quality |
| XTTS v2 | Legacy | Flexible, multilingual |
| MMS | Meta | 1100+ languages, African |
| VITS | ESPnet2 | Language-specific |

## Conventions

### Naming
```python
class ServiceName:           # PascalCase classes
    _instance = None         # Singleton pattern

    def get_data(self):      # snake_case methods
        pass

UPPER_CASE_CONSTANTS = 42    # Constants
_private_method()            # Single underscore prefix
```

### Service Pattern (Singleton)
```python
class ServiceName:
    _instance = None
    _lock = threading.Lock()

    def __new__(cls):
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = super().__new__(cls)
        return cls._instance
```

### Async Task Management
```python
self.active_tasks: set[asyncio.Task] = set()
task = asyncio.create_task(coroutine())
self.active_tasks.add(task)
task.add_done_callback(self.active_tasks.discard)
```

### Logging
```python
import logging
logger = logging.getLogger(__name__)
logger.info("[TRANSLATOR] Service initialized")
logger.error("[TRANSLATOR] Critical error", exc_info=True)
```

### Error Handling
- Try/catch with traceback logging
- Graceful degradation: Redis → memory fallback
- No automatic retry (explicit in handlers)
- FFmpeg subprocess errors wrapped with context

## Configuration (Environment)
```env
FASTAPI_PORT=8000
ZMQ_PORT=5555
MODELS_PATH=/app/models
TTS_MODEL=chatterbox
WHISPER_MODEL=large-v3
REDIS_URL=redis://redis:6379
BATCH_SIZE=32
CONCURRENT_TRANSLATIONS=10
TRANSLATION_TIMEOUT=20
GPU_MEMORY_FRACTION=0.8
```

## Critical Version Constraints
```
transformers>=4.46.3    # LOCKED for Chatterbox compatibility
torch>=2.2.0            # CPU default
faster-whisper>=1.2.1   # STT
chatterbox-tts>=0.1.6   # Installed with --no-deps in Docker
```

## Testing
```bash
pytest tests/ -v                      # All tests
pytest tests/ -v -k "voice_clone"     # Pattern match
pytest tests/ -v --cov=src            # With coverage
```
- `pytest-asyncio` with `asyncio_mode = "auto"`
- Markers: `@pytest.mark.unit`, `@pytest.mark.integration`
- Fixtures in `conftest.py` (mock ZMQ, TTS, DB)

### Doubles de service : `create_autospec`, jamais `MagicMock()` nu

Un `MagicMock()` nu accepte **n'importe quel argument nommé** et **fabrique
n'importe quel attribut demandé**. C'est exactement le profil des deux pannes
d'intégration qui ont tué `voice_analyze` et `voice_compare` en production
pendant que leurs témoins restaient verts (cycle 90) :

```python
self.voice_analyzer.analyze(audio_path=…, analysis_types=…)  # TypeError réel
self.voice_analyzer.compare_voices(…)                        # AttributeError réel
```

`operation_handlers` appelait une API composite qui n'existait sur **aucune** des
deux classes d'analyseur du dépôt (`VoiceAnalyzerService` a `analyze(audio_path,
use_cache)` et `compare(…)` ; `voice_clone.VoiceAnalyzer` a `analyze_audio` et
`compare_voices(original_path, cloned_path)`). Les exceptions étaient avalées par
le `except Exception` du handler et servies en `INTERNAL_ERROR`.

```python
service = create_autospec(VoiceAnalyzerService, instance=True)
service.analyze.return_value = mock_result   # jamais `service.analyze = AsyncMock(…)`
```

**`spec=` ne suffit pas** : il contrôle l'EXISTENCE des attributs, pas les
signatures — et une réassignation d'attribut efface ce qu'il y avait posé.
Mesuré : sous `spec=`, la production revertie laissait le témoin passer.

Et **la charge utile d'un double se CAPTURE, elle ne s'invente pas.** Celui-ci
rendait du camelCase (`timbre`, `spectralCentroid`) qu'aucun émetteur du dépôt ne
produit — `VoiceCharacteristics.to_dict()` rend du snake_case imbriqué
(`spectral.centroid_hz`). La fixture propageait la fiction que la passerelle
déclarait de son côté.

Enfin : **un témoin qui assert `result['type'] in ['voice_api_success',
'voice_api_error']` ne peut pas tomber.** Il n'atteste rien.

### `except Exception` large : la panne devient un code d'erreur

Les handlers de `voice_api/` enveloppent chaque opération dans un
`except Exception → error_code="INTERNAL_ERROR"`. C'est voulu (le ZMQ ne doit pas
tomber sur une requête), mais cela transforme une erreur de PROGRAMMATION —
mauvaise signature, attribut inexistant — en réponse d'erreur ordinaire,
indiscernable d'un audio illisible. Le `logger.error` porte le message réel :
**c'est le seul endroit où la différence est visible.** En doutant d'une
opération voix, lire les logs avant de conclure à un problème de données.

## Build & Deploy
- Docker: `python:3.11-slim`, multi-stage
- CPU/GPU variants via `TORCH_BACKEND` build arg
- Models cached in `/app/models/` (huggingface, whisper, openvoice)
- Health checks: `/health`, `/ready`, `/live`
- Port 8000

## Key Rules
1. Always `async/await` (framework is async-first)
2. Wrap optional imports in try/except (graceful degradation)
3. Use dataclasses for data transfer objects
4. Add `[TRANSLATOR]` prefix to all log messages
5. Implement Singleton for expensive resources (models, connections)
6. Add type hints everywhere, including `Optional[]`
7. Use `field(default_factory=...)` for mutable defaults

## Architectural Decisions
Voir `decisions.md` dans ce rpertoire pour l'historique des choix architecturaux (FastAPI, Faster-Whisper, NLLB-200, multi-backend TTS, ZeroMQ, worker pool, Redis fallback, OpenVoice V2, uv, singletons, config, audio pipeline) avec contexte, alternatives rejetes et consquences.

## Pilotage & maturité (règle transverse — détail dans le `CLAUDE.md` racine)
- **Le pilotage se fait EXCLUSIVEMENT sur GitHub** (projet « Meeshy — pilotage », milestones, issues) : toute tâche de ce répertoire est une issue au titre sémantique, passée `In Progress` au démarrage et fermée par le commit qui la livre (`Closes #n`). Pas de `todo.md`, pas de page « progress » ; les artifacts servent aux brouillons, au design et aux comptes rendus — jamais à l'état.
- **Chaque feature est portée à maturité sur les treize dimensions** (sécurité, performance, mémoire, fluidité, accessibilité, cohérence de positionnement, facilité d'usage, UX, compatibilité, utilité, maintenabilité, simplicité d'usage, complétude). Ici, les témoins qui comptent d'abord : latence par langue et par longueur telle que l'utilisateur la PERÇOIT, mémoire GPU/CPU des modèles chargés (et GPU réellement utilisé), qualité mesurée — aucun repli silencieux vers `fra_Latn`, couverture RÉELLE des langues offertes (complétude), pins de version tenus (compatibilité).
- **La complexité se paie dans le code, jamais chez l'utilisateur.** Une lenteur, une saccade, une action sans feedback immédiat sont des bugs, pas de la dette : ils ont au moins la priorité de la feature qu'ils dégradent. Le commentaire de clôture d'une issue dit quelles dimensions sont mûres et ouvre une issue par dimension restante.

## Quality Gate
Codex will review your output once you are done. Self-evaluate and ensure consistent, coherent code before marking any task as complete.
