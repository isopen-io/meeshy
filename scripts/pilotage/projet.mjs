// Tient le projet « Meeshy — pilotage » à jour depuis les issues, les PR et un dispatch (#24158).
// Logique pure : le workflow `.github/workflows/pilotage-projet.yml` en applique le plan par GraphQL.

const KEYWORD = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?)\b[\s:]*((?:(?:[\w.-]+\/[\w.-]+)?#\d+(?:\s*(?:,|\bet\b|\band\b)\s*)?)+)/gi;
const REF = /(?:([\w.-]+\/[\w.-]+))?#(\d+)/g;

const unique = (values) => [...new Set(values)];

export const issueRefs = (text, repo) => unique(
  [...String(text ?? '').matchAll(KEYWORD)].flatMap(([, list]) =>
    [...list.matchAll(REF)]
      .filter(([, owner]) => !owner || owner.toLowerCase() === repo.toLowerCase())
      .map(([, , n]) => Number(n))),
);

const fold = (text) => String(text).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

const isRealDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const DATE_FIELDS = [['debut', 'Début'], ['echeance', 'Échéance']];

export const bodyDates = (body) => Object.fromEntries(
  String(body ?? '').split('\n').flatMap((line) => {
    const match = /^[\s*_>-]*([^:*_]+?)[\s*_]*:\s*(\S+)\s*$/.exec(line);
    if (!match) return [];
    const field = DATE_FIELDS.find(([key]) => fold(match[1]) === key);
    return field && isRealDate(match[2]) ? [[field[1], match[2]]] : [];
  }),
);

const step = (number, set, setIfEmpty = {}) => ({ number, set, setIfEmpty });
const PR_ACTIVE = new Set(['opened', 'reopened', 'edited', 'ready_for_review']);

const issuePlan = ({ action, issue }) => {
  const dates = bodyDates(issue.body);
  if (action === 'opened') return [step(issue.number, dates, { Status: 'Todo' })];
  if (action === 'edited') return Object.keys(dates).length ? [step(issue.number, dates)] : [];
  if (action === 'closed') return [step(issue.number, { Status: 'Done' })];
  if (action === 'reopened') return [step(issue.number, { Status: 'In Progress' })];
  return [];
};

export const planFromEvent = (name, payload, repo) => {
  if (name === 'issues') return issuePlan(payload);
  if (name === 'pull_request' && PR_ACTIVE.has(payload.action)) {
    return issueRefs(payload.pull_request.body, repo).map((n) => step(n, { Status: 'In Progress' }));
  }
  return [];
};

const DISPATCH_FIELDS = [['status', 'Status'], ['debut', 'Début'], ['echeance', 'Échéance'], ['priorite', 'Priorité'], ['horizon', 'Horizon']];

export const dispatchPlan = (inputs) => {
  const numbers = unique([...String(inputs.issues ?? '').matchAll(/\d+/g)].map(([n]) => Number(n)));
  if (!numbers.length) throw new Error(`Aucune issue dans « ${inputs.issues ?? ''} ».`);
  const set = Object.fromEntries(DISPATCH_FIELDS
    .map(([key, field]) => [field, String(inputs[key] ?? '').trim()])
    .filter(([, value]) => value));
  ['Début', 'Échéance'].filter((field) => set[field] && !isRealDate(set[field])).forEach((field) => {
    throw new Error(`${field} « ${set[field]} » : attendu AAAA-MM-JJ.`);
  });
  return numbers.map((n) => step(n, set));
};

export const resolveOption = (options, wanted) => {
  const target = fold(wanted);
  return options.find((option) => fold(option.name) === target)
    ?? options.find((option) => fold(option.name).replace(/^\d+\s*·\s*/, '') === target)
    ?? (/^\d+$/.test(target) ? options.find((option) => fold(option.name).startsWith(`${target} `)) : undefined);
};
