import { ChildProcess, spawn, spawnSync } from 'child_process';
import os from 'os';
import { Provider } from './types';

export const AI_ENV = {
  ...process.env,
  LANG: 'C.UTF-8',
  LC_ALL: 'C.UTF-8',
  PYTHONIOENCODING: 'utf-8',
  PYTHONUTF8: '1',
};

export function isCommandAvailable(cmd: string): boolean {
  try {
    const checker = process.platform === 'win32' ? 'where' : 'which';
    const res = spawnSync(checker, [cmd], { stdio: 'ignore', env: AI_ENV });
    return res.status === 0;
  } catch {
    return false;
  }
}

const executableCache = new Map<string, string>();

export function resolveExecutable(cmd: string): string {
  const cached = executableCache.get(cmd);
  if (cached) return cached;
  const resolved = resolveExecutableUncached(cmd);
  executableCache.set(cmd, resolved);
  return resolved;
}

function resolveExecutableUncached(cmd: string): string {
  if (process.platform === 'win32') {
    try {
      const res = spawnSync('where', [cmd], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        env: AI_ENV,
      });
      if (res.status === 0 && res.stdout) {
        const lines = res.stdout
          .trim()
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const preferred = lines.find((p) => {
          const lower = p.toLowerCase();
          return lower.endsWith('.exe') || lower.endsWith('.cmd') || lower.endsWith('.bat');
        });
        if (preferred) return preferred;
        if (lines[0]) return lines[0];
      }
    } catch {
      // 무시
    }
  }
  return cmd;
}

export interface AiExecutionResult {
  success: boolean;
  output: string;
  exitCode: number;
  timedOut?: boolean;
}

/** 실행 중인 AI CLI 프로세스 (종료/취소 시 함께 정리) */
const activeChildren = new Set<ChildProcess>();
let exitHandlerRegistered = false;

/**
 * 실행 중인 모든 AI CLI 프로세스 종료
 * (리뷰 후 취소 등으로 백그라운드 생성 결과가 필요 없어졌을 때 고아 프로세스 방지)
 */
export function killActiveAiProcesses(): void {
  for (const child of activeChildren) {
    try {
      child.kill('SIGTERM');
    } catch {
      // 무시
    }
  }
  activeChildren.clear();
}

function trackChild(child: ChildProcess): void {
  activeChildren.add(child);
  const untrack = () => activeChildren.delete(child);
  child.once('close', untrack);
  child.once('error', untrack);
  if (!exitHandlerRegistered) {
    exitHandlerRegistered = true;
    process.on('exit', killActiveAiProcesses);
  }
}

/** 기본 AI CLI 응답 대기 시간 (초) */
export const DEFAULT_AI_TIMEOUT_SECONDS = 180;

/**
 * 프롬프트를 stdin으로 전달할 수 있는 provider 여부
 * (stdin 전달 시 명령줄 인자 길이 제한이 없어져 더 큰 diff를 보낼 수 있음)
 */
export function supportsStdinPrompt(provider: Provider): boolean {
  return provider === 'claude';
}

/**
 * provider별로 프롬프트에 담을 수 있는 diff 최대 길이(문자 수)
 */
export function getDiffBudget(provider: Provider): number {
  if (supportsStdinPrompt(provider)) return 60000;
  // Windows 및 터미널 인자 길이 제한(32KB)을 고려
  return process.platform === 'win32' ? 12000 : 25000;
}

function extractJsonResponse(rawStdout: string): { ok: boolean; text: string } {
  const trimmed = rawStdout.trim();
  if (!trimmed) return { ok: false, text: '' };

  const tryParse = (str: string) => {
    try {
      const parsed = JSON.parse(str);
      if (!parsed || typeof parsed !== 'object') return null;

      // agy JSON format: { status: "SUCCESS", response: "..." }
      if (typeof parsed.response === 'string') {
        const isSuccess = !parsed.status || parsed.status === 'SUCCESS';
        return { ok: isSuccess, text: parsed.response.trim() };
      }

      // claude JSON format: { type: "result", subtype: "success", is_error: false, result: "..." }
      if (typeof parsed.result === 'string') {
        const isSuccess = parsed.is_error !== true && (!parsed.subtype || parsed.subtype === 'success');
        return { ok: isSuccess, text: parsed.result.trim() };
      }
    } catch {
      // 무시
    }
    return null;
  };

  const direct = tryParse(trimmed);
  if (direct) return direct;

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const sliced = tryParse(trimmed.slice(firstBrace, lastBrace + 1));
    if (sliced) return sliced;
  }

  return { ok: true, text: trimmed };
}

/**
 * AI CLI 실행 (Promise 기반 비동기 프로세스)
 */
export async function executeAiCli(params: {
  provider: Provider;
  prompt: string;
  model?: string;
  timeoutMs?: number;
}): Promise<AiExecutionResult> {
  const { provider, prompt, model } = params;
  const timeoutMs = params.timeoutMs ?? DEFAULT_AI_TIMEOUT_SECONDS * 1000;
  const useStdin = supportsStdinPrompt(provider);

  const args: string[] = [];
  if (model) {
    args.push('--model', model);
  }

  if (provider === 'claude') {
    // 커스텀 스킬/규칙/플러그인 및 도구 호출 배제 + JSON 출력
    // 프롬프트는 stdin으로 전달 (명령줄 길이 제한 회피)
    args.push('--safe-mode', '--tools', '', '--output-format', 'json', '-p');
  } else {
    // agy: 커스텀 스킬 및 슬래시 커맨드 확장 비활성화
    // --output-format json 으로 모델 내부 추론(thinking)과 최종 응답(response) 분리
    args.push('--disable-slash-commands', '--output-format', 'json', '--print', prompt);
  }

  const executable = resolveExecutable(provider);

  return new Promise<AiExecutionResult>((resolve) => {
    let settled = false;
    const finish = (result: AiExecutionResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(killTimer);
      resolve(result);
    };

    const child = spawn(executable, args, {
      cwd: os.tmpdir(),
      stdio: [useStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      env: AI_ENV,
    });
    trackChild(child);

    let killTimer: NodeJS.Timeout | undefined;
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      // SIGTERM을 무시하는 경우 강제 종료
      killTimer = setTimeout(() => child.kill('SIGKILL'), 3000);
      finish({
        success: false,
        output: `AI CLI timed out after ${Math.round(timeoutMs / 1000)}s`,
        exitCode: 124,
        timedOut: true,
      });
    }, timeoutMs);

    if (useStdin && child.stdin) {
      child.stdin.on('error', () => {
        // 프로세스가 먼저 종료된 경우(EPIPE) 무시 — close 이벤트에서 처리
      });
      child.stdin.end(prompt, 'utf8');
    }

    child.stdout!.setEncoding('utf8');
    child.stderr!.setEncoding('utf8');

    let stdout = '';
    let stderr = '';

    child.stdout!.on('data', (chunk: string) => {
      stdout += chunk;
    });

    child.stderr!.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.on('error', () => {
      finish({
        success: false,
        output: stderr || 'Process execution error',
        exitCode: 1,
      });
    });

    child.on('close', (code) => {
      if (code === 0 && stdout.trim()) {
        const extracted = extractJsonResponse(stdout);
        finish({
          success: extracted.ok && Boolean(extracted.text),
          output: extracted.text,
          exitCode: code ?? 0,
        });
        return;
      }

      const combined = (stdout + '\n' + stderr).trim();
      finish({
        success: code === 0,
        output: stdout.trim() || combined,
        exitCode: code ?? 1,
      });
    });
  });
}

export interface ModelItem {
  id: string;
  displayName: string;
}

/**
 * Provider별 사용 가능한 모델 목록 조회
 */
export async function fetchAvailableModels(provider: Provider): Promise<ModelItem[]> {
  if (provider === 'claude') {
    // 별칭(alias)은 Claude Code가 항상 최신 모델로 연결하므로 우선 노출
    return [
      { id: 'haiku', displayName: 'Haiku (latest - fastest, recommended)' },
      { id: 'sonnet', displayName: 'Sonnet (latest)' },
      { id: 'opus', displayName: 'Opus (latest)' },
      { id: 'fable', displayName: 'Fable (latest - most capable)' },
    ];
  }

  // agy models 조회
  try {
    const executable = resolveExecutable('agy');
    const res = spawnSync(executable, ['models'], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      env: AI_ENV,
      timeout: 30000,
    });
    if (res.status === 0 && res.stdout) {
      const lines = res.stdout.split('\n').filter(Boolean);
      const list: ModelItem[] = [];
      for (const line of lines) {
        if (line.includes('Fetching')) continue;
        const [id, name] = line.split('\t');
        if (id) {
          list.push({ id: id.trim(), displayName: name ? `${name.trim()} (${id.trim()})` : id.trim() });
        }
      }
      if (list.length > 0) return list;
    }
  } catch {
    // 조회 실패 시
  }

  return [];
}

/**
 * 여러 AI 프롬프트를 동시성 제어(Worker pool)를 통해 병렬로 실행
 */
export async function executeParallelAiCli<T>(
  items: T[],
  worker: (item: T, index: number) => Promise<AiExecutionResult>,
  concurrency = 3
): Promise<AiExecutionResult[]> {
  const results: AiExecutionResult[] = new Array(items.length);
  let currentIndex = 0;

  async function runner() {
    while (currentIndex < items.length) {
      const idx = currentIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    () => runner()
  );
  await Promise.all(workers);
  return results;
}
