// LES AGENTS : le même modèle local, conduit par OpenCode, Claude Code ou Codex (#26358).
//
// Chacun reçoit les mêmes règles et tourne dans le même bac à sable. Aucun ne parle à son
// fournisseur : l'adresse du modèle est celle de ce Mac.

import { homedir } from 'node:os';
import { join } from 'node:path';

export const AGENTS = ['opencode', 'claude', 'codex'];
export const CONTEXTE = 131_072;

export const commandeAgent = (agent, { texte, titre, lecture, maison, modele, port }) => {
  const base = `http://127.0.0.1:${port}`;
  const regles = join(maison, 'config/opencode/AGENTS.md');
  if (agent === 'opencode') {
    return {
      cmd: ['opencode', 'run', '--standalone', '--auto', '--agent', lecture ? 'relecteur' : 'build', '--model', 'local/muse', '--title', titre, texte],
      env: {}, lire: [],
    };
  }
  if (agent === 'claude') {
    const interdits = ['WebSearch', 'WebFetch', ...(lecture ? ['Edit', 'Write', 'NotebookEdit'] : [])];
    return {
      // `--bare` : ni CLAUDE.md (60 000 jetons ici), ni extensions, ni trousseau.
      cmd: ['claude', '--bare', '-p', texte, '--model', modele, '--permission-mode', 'bypassPermissions', '--append-system-prompt-file', regles,
        '--strict-mcp-config', '--no-session-persistence', '--disallowedTools', ...interdits],
      env: {
        CLAUDE_CONFIG_DIR: join(maison, 'claude'), CLAUDE_CODE_TMPDIR: join(maison, 'tmp'), ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'local',
        ANTHROPIC_DEFAULT_OPUS_MODEL: modele, ANTHROPIC_DEFAULT_SONNET_MODEL: modele, ANTHROPIC_DEFAULT_HAIKU_MODEL: modele,
        CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(CONTEXTE), CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(CONTEXTE),
        CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1', CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
      },
      lire: [join(homedir(), '.local/share/claude'), join(homedir(), '.local/bin')],
    };
  }
  if (agent === 'codex') {
    const reglages = {
      model: JSON.stringify(modele), model_provider: '"local"', web_search: '"disabled"',
      'model_providers.local': `{name="Local",base_url="${base}/v1",env_key="CLE_LOCALE",wire_api="responses"}`,
      model_context_window: String(CONTEXTE), model_auto_compact_token_limit: String(Math.floor(CONTEXTE * 0.9)),
    };
    return {
      // Le bac de Codex ne s'emboîte pas dans le nôtre : c'est nono qui protège.
      cmd: ['codex', ...Object.entries(reglages).flatMap(([k, v]) => ['-c', `${k}=${v}`]), 'exec', '--dangerously-bypass-approvals-and-sandbox',
        '--skip-git-repo-check', '--ephemeral', texte],
      env: { CODEX_HOME: join(maison, 'codex'), CLE_LOCALE: 'local' }, lire: [],
    };
  }
  throw new Error(`agent inconnu : ${agent} (${AGENTS.join(', ')})`);
};
