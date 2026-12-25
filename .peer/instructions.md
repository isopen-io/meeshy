# Meeshy

- Each area's rules are in its `CLAUDE.md` (`apps/web` has none: read `apps/web/decisions.md`). They are very long: `grep` them, never open them whole.
- Strict TypeScript: never `any`; `unknown` validated at the edges, immutable data, pure functions, early returns. A function has 80 lines at most, a file 1200: when a file is already beyond that, extract before adding.
- Shared types live in `packages/shared/types/`. API answers go through `sendSuccess` and `sendError`.
- Backward compatible: an old client works with the new server, and the other way round.
- Displayed content follows the Prisme (root `CLAUDE.md`): the original by default, a gesture away from the translation. No screen decides alone: `resolveTranslationDisplay()` does. An interface string exists in every language of the catalogue.
- Screens: the cache shows at once, an action answers at once, offline works, empty, loading and error states exist, accessibility is set.
