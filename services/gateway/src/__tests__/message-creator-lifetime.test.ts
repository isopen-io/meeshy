/**
 * #26334 — tout créateur de `Message` grave l'échéance de durée de vie. Le
 * balayage des créateurs (`message-creator-sweep`) garantit que chacun étale
 * `LIVE_MESSAGE_MARK` ; celui-ci, que l'échéance voyage à côté, sur la même ligne.
 */
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..');
const spreads = execFileSync('grep', ['-rln', '--include=*.ts', '--exclude-dir=__tests__', '[.][.][.]LIVE_MESSAGE_MARK', SRC], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .flatMap((file) =>
    readFileSync(file, 'utf8').split('\n').filter((line) => line.includes('...LIVE_MESSAGE_MARK')).map((line) => ({ file: file.slice(SRC.length + 1), line })));

describe('créateurs de Message', () => {
  it('le balayage voit les créateurs du dépôt', () => {
    expect(spreads.length).toBeGreaterThanOrEqual(6);
  });

  it.each(spreads)('$file grave l’échéance de durée de vie', ({ line }) => {
    expect(line).toMatch(/\.\.\.\(await lifetimeAtSend\(/);
  });
});
