/**
 * Sans `serverSelectionTimeoutMS`, le pilote MongoDB attend 30 s un serveur absent : pendant une coupure, chaque requête
 * retient la passerelle et la personne une demi-minute. Mesuré, base arrêtée : 30 000 ms sans, 3 009 à 3 031 ms avec
 * 3 000 (#26468). La production lit son adresse dans le `.env` du serveur : ce témoin ne la voit pas.
 *
 * @jest-environment node
 */
import fs from 'fs';
import path from 'path';

const COMPOSE_DIR = path.resolve(__dirname, '..', '..', '..', '..', '..', '..', 'infrastructure', 'docker', 'compose');

const databaseUrlOf = (file: string, service: string): string => {
  const lines = fs.readFileSync(path.join(COMPOSE_DIR, file), 'utf8').split('\n');
  const start = lines.indexOf(`  ${service}:`);
  const line = lines.slice(start + 1).find((candidate) => /DATABASE_URL[=:]/.test(candidate));
  return line?.replace(/^.*?DATABASE_URL[=:]\s*/, '').trim() ?? '';
};

it.each([
  ['docker-compose.dev.yml', 'gateway'],
  ['docker-compose.local.yml', 'gateway'],
  ['docker-compose.staging.yml', 'gateway-staging'],
])('%s : la passerelle abandonne une base absente en 3 secondes', (file, service) => {
  const url = databaseUrlOf(file, service);

  expect(url).toMatch(/^mongodb:\/\//);
  expect(new URLSearchParams(url.split('?')[1]).get('serverSelectionTimeoutMS')).toBe('3000');
});
