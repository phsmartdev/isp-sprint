/** Lido somente na compilação. Nenhuma chamada de rede ou acesso ao git em tempo de execução. */
import { execFileSync } from 'node:child_process';
import { APP_VERSION, RELEASE_HISTORY, type BuildIdentity } from '../packages/shared/src/releaseHistory';
import rootPackage from '../package.json';

const git = (...args: string[]) => {
  try { return execFileSync('git', args, { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; }
};
const validSha = (v: string | null | undefined): string | null => v && /^[a-f0-9]{40,64}$/i.test(v) ? v.toLowerCase() : null;
export function collectBuildIdentity(): BuildIdentity {
  if (rootPackage.version !== APP_VERSION || new Set(RELEASE_HISTORY.map((r) => r.version)).size !== RELEASE_HISTORY.length || !RELEASE_HISTORY.every((r) => /^\d+\.\d+\.\d+$/.test(r.version))) throw new Error('Versionamento RevOps inválido: confira o package.json e o histórico de versões.');
  const gitCommit = validSha(git('rev-parse', 'HEAD'));
  const commit = gitCommit ?? validSha(process.env.VERCEL_GIT_COMMIT_SHA) ?? null;
  const status = gitCommit ? git('status', '--porcelain', '--untracked-files=no') : null;
  return { commit, builtAt: new Date().toISOString(), modified: status === null ? null : status.length > 0 };
}
