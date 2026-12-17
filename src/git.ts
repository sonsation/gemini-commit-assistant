import { execSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { GitChangeStats, FileDiff, ChangedFile } from './types';

const GIT_ENV = {
  ...process.env,
  LANG: 'C.UTF-8',
  LC_ALL: 'C.UTF-8',
};

const GIT_COMMON_ARGS = [
  '-c',
  'core.quotepath=false',
  '-c',
  'i18n.commitEncoding=utf-8',
  '-c',
  'i18n.logOutputEncoding=utf-8',
];

let activeSnapshotPath: string | null = null;
let cleanupHandlerRegistered = false;

function cleanOldSnapshots(gitDir: string): void {
  try {
    const files = fs.readdirSync(gitDir);
    const now = Date.now();
    for (const f of files) {
      if (f.startsWith('index_aic_')) {
        const fullPath = path.join(gitDir, f);
        try {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs > 3600 * 1000) {
            fs.unlinkSync(fullPath);
          }
        } catch {
          // 무시
        }
      }
    }
  } catch {
    // 무시
  }
}

export function cleanupIndexSnapshot(): void {
  if (activeSnapshotPath) {
    const target = activeSnapshotPath;
    activeSnapshotPath = null;
    try {
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
    } catch {
      // 무시
    }
  }
}

export function createIndexSnapshot(): boolean {
  try {
    cleanupIndexSnapshot();

    const rawPath = runGit(['rev-parse', '--git-path', 'index']);
    if (!rawPath) return false;
    const realIndexPath = path.resolve(rawPath);
    if (!fs.existsSync(realIndexPath)) return false;

    const gitDir = path.dirname(realIndexPath);
    cleanOldSnapshots(gitDir);

    const snapshotPath = path.join(gitDir, `index_aic_${Date.now()}_${process.pid}`);
    fs.copyFileSync(realIndexPath, snapshotPath);
    activeSnapshotPath = snapshotPath;

    if (!cleanupHandlerRegistered) {
      cleanupHandlerRegistered = true;
      process.once('exit', () => cleanupIndexSnapshot());
      process.once('SIGINT', () => {
        cleanupIndexSnapshot();
        process.exit(130);
      });
      process.once('SIGTERM', () => {
        cleanupIndexSnapshot();
        process.exit(143);
      });
    }

    return true;
  } catch {
    activeSnapshotPath = null;
    return false;
  }
}

export function getActiveIndexSnapshot(): string | null {
  return activeSnapshotPath;
}

function runGit(args: string[]): string {
  try {
    const env: NodeJS.ProcessEnv = {
      ...GIT_ENV,
      ...(activeSnapshotPath ? { GIT_INDEX_FILE: activeSnapshotPath } : {}),
    };
    const res = spawnSync('git', [...GIT_COMMON_ARGS, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    if (res.status === 0) {
      return res.stdout.trim();
    }
  } catch {
    // 무시
  }
  return '';
}

export function isInsideGitRepo(): boolean {
  try {
    const res = spawnSync('git', [...GIT_COMMON_ARGS, 'rev-parse', '--is-inside-work-tree'], {
      stdio: 'ignore',
      env: GIT_ENV,
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

export function stageAll(): boolean {
  try {
    const res = spawnSync('git', [...GIT_COMMON_ARGS, 'add', '.'], {
      stdio: 'inherit',
      env: GIT_ENV,
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

function hasHeadCommit(): boolean {
  try {
    const res = spawnSync('git', [...GIT_COMMON_ARGS, 'rev-parse', '--verify', 'HEAD'], {
      stdio: 'ignore',
      env: GIT_ENV,
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

function runGitPathBatch(baseArgs: string[], paths: string[]): boolean {
  if (paths.length === 0) return true;
  const BATCH_SIZE = 100;
  for (let i = 0; i < paths.length; i += BATCH_SIZE) {
    const batch = paths.slice(i, i + BATCH_SIZE);
    const res = spawnSync('git', [...GIT_COMMON_ARGS, ...baseArgs, '--', ...batch], {
      stdio: 'inherit',
      env: GIT_ENV,
    });
    if (res.status !== 0) return false;
  }
  return true;
}

export function getChangedFiles(): ChangedFile[] {
  try {
    const res = spawnSync(
      'git',
      [...GIT_COMMON_ARGS, 'status', '--porcelain', '-z', '-uall'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: GIT_ENV,
      }
    );
    if (res.status !== 0 || !res.stdout) return [];

    const tokens = res.stdout.split('\0');
    const files: ChangedFile[] = [];

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (!token || token.length < 4) continue;

      const x = token[0];
      const y = token[1];
      const filePath = token.slice(3);
      let oldPath: string | undefined;

      if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
        oldPath = tokens[++i];
      }

      const isUntracked = x === '?' && y === '?';
      const staged = !isUntracked && x !== ' ';
      const unstaged = isUntracked || y !== ' ';

      let statusLabel = '';
      if (isUntracked) {
        statusLabel = '??';
      } else if (x !== ' ' && y !== ' ') {
        statusLabel = `${x}${y}`;
      } else {
        statusLabel = x !== ' ' ? x : y;
      }

      files.push({
        path: filePath,
        oldPath,
        status: statusLabel,
        staged,
        unstaged,
      });
    }

    return files;
  } catch {
    return [];
  }
}

export function stageFiles(paths: string[]): boolean {
  return runGitPathBatch(['add'], paths);
}

export function unstageFiles(paths: string[]): boolean {
  if (paths.length === 0) return true;
  if (hasHeadCommit()) {
    return runGitPathBatch(['reset', '-q', 'HEAD'], paths);
  }
  return runGitPathBatch(['rm', '--cached', '-q'], paths);
}

export function applyFileSelection(files: ChangedFile[], selectedIndices: number[]): boolean {
  const selectedSet = new Set(selectedIndices);
  const toStage: string[] = [];
  const toUnstage: string[] = [];

  files.forEach((file, idx) => {
    if (selectedSet.has(idx)) {
      if (!file.staged || file.unstaged) {
        toStage.push(file.path);
        if (file.oldPath) toStage.push(file.oldPath);
      }
    } else if (file.staged) {
      toUnstage.push(file.path);
      if (file.oldPath) toUnstage.push(file.oldPath);
    }
  });

  if (toUnstage.length > 0 && !unstageFiles(toUnstage)) {
    return false;
  }
  if (toStage.length > 0 && !stageFiles(toStage)) {
    return false;
  }
  return true;
}

// 외부 diff 도구/컬러 설정과 무관하게 항상 순수 텍스트 diff를 얻기 위한 공통 옵션
const DIFF_ARGS = ['diff', '--no-ext-diff', '--no-color'];

export function getStagedDiff(): string {
  return runGit([...DIFF_ARGS, '--cached']);
}

/**
 * Staged diff를 개별 파일 단위(FileDiff)로 분할하여 반환
 */
export function getStagedFilesDiffList(stagedDiff?: string): FileDiff[] {
  const fullDiff = stagedDiff ?? getStagedDiff();
  if (!fullDiff) return [];

  const rawChunks = fullDiff.split(/(?=^diff --git )/m).filter(Boolean);
  const result: FileDiff[] = [];

  for (const chunk of rawChunks) {
    const match = chunk.match(/^diff --git a\/(.+?) b\/(.+?)(?:\r?\n|$)/m);
    let fileName = 'unknown';
    if (match) {
      fileName = match[2] !== '/dev/null' && match[2] !== 'dev/null' ? match[2] : match[1];
    }
    result.push({
      file: fileName,
      diff: chunk.trim(),
    });
  }

  return result;
}

export function getUnstagedDiff(): string {
  return runGit(DIFF_ARGS);
}

export function getPorcelainStatus(): string {
  return runGit(['status', '--porcelain']);
}

export function getShortStatus(): string {
  return runGit(['status', '--short']);
}

export function getStagedNameStatus(): string {
  return runGit([...DIFF_ARGS, '--cached', '--name-status']);
}

export function getStagedStat(): string {
  return runGit([...DIFF_ARGS, '--cached', '--stat']);
}

export function getCurrentBranch(): string {
  return runGit(['rev-parse', '--abbrev-ref', 'HEAD']);
}

/**
 * Git 브랜치 이름에서 이슈 번호/티켓 키 추출 (예: PROJ-123, #45, gh-88)
 */
export function detectIssueKey(): string | null {
  const branch = getCurrentBranch();
  if (!branch) return null;

  // 1. JIRA 스타일: 대문자 영문(2~10자) + 하이픈 + 숫자
  const jiraMatch = branch.match(/[A-Z]{2,10}-[0-9]+/);
  if (jiraMatch) return jiraMatch[0];

  // 2. #숫자 스타일
  const hashMatch = branch.match(/#[0-9]+/);
  if (hashMatch) return hashMatch[0];

  // 3. issue-숫자 or gh-숫자
  const issueMatch = branch.match(/(?:issue|gh)-?([0-9]+)/i);
  if (issueMatch && issueMatch[1]) return `#${issueMatch[1]}`;

  return null;
}

export function getChangeStats(nameStatus?: string): GitChangeStats {
  const status = nameStatus ?? getStagedNameStatus();
  if (!status) return { added: 0, modified: 0, deleted: 0 };

  const lines = status.split('\n').filter(Boolean);
  let added = 0;
  let modified = 0;
  let deleted = 0;

  for (const line of lines) {
    const s = line.trim().charAt(0);
    if (s === 'A') {
      added++;
    } else if (s === 'M' || s === 'R' || s === 'C') {
      modified++;
    } else if (s === 'D') {
      deleted++;
    }
  }

  return { added, modified, deleted };
}

export function commitWithFile(filePath: string): boolean {
  const env: NodeJS.ProcessEnv = {
    ...GIT_ENV,
    ...(activeSnapshotPath ? { GIT_INDEX_FILE: activeSnapshotPath } : {}),
  };
  const res = spawnSync('git', [...GIT_COMMON_ARGS, 'commit', '-F', filePath], {
    stdio: 'inherit',
    env,
  });
  if (res.status === 0) {
    cleanupIndexSnapshot();
    runGit(['update-index', '-q', '--refresh']);
    return true;
  }
  return false;
}

export function commitWithMessage(msg: string): boolean {
  const tmpFile = path.join(os.tmpdir(), `aic_msg_${Date.now()}_${process.pid}.txt`);
  try {
    fs.writeFileSync(tmpFile, msg, 'utf8');
    return commitWithFile(tmpFile);
  } finally {
    try {
      if (fs.existsSync(tmpFile)) {
        fs.unlinkSync(tmpFile);
      }
    } catch {
      // 무시
    }
  }
}

export function commitInteractive(): number {
  const env: NodeJS.ProcessEnv = {
    ...GIT_ENV,
    ...(activeSnapshotPath ? { GIT_INDEX_FILE: activeSnapshotPath } : {}),
  };
  const res = spawnSync('git', [...GIT_COMMON_ARGS, 'commit'], {
    stdio: 'inherit',
    env,
  });
  if (res.status === 0) {
    cleanupIndexSnapshot();
    runGit(['update-index', '-q', '--refresh']);
  }
  return res.status ?? 1;
}

export function setupGitAlias(): boolean {
  try {
    execSync('git config --global alias.aic "!aic"', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function unsetupGitAlias(): boolean {
  try {
    execSync('git config --global --unset alias.aic', { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
