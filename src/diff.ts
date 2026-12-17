import { FileDiff } from './types';

/**
 * 커밋 메시지 판단에 거의 도움이 되지 않는 파일(lock, 빌드 산출물, 소스맵 등)
 * — diff 본문 대신 헤더만 보내 프롬프트 용량을 절약한다.
 */
const LOW_SIGNAL_PATTERNS: RegExp[] = [
  /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|deno\.lock)$/,
  /(^|\/)(Cargo\.lock|Gemfile\.lock|poetry\.lock|Pipfile\.lock|uv\.lock|composer\.lock|go\.sum|Podfile\.lock|pubspec\.lock|flake\.lock)$/,
  /\.min\.(js|css|mjs)$/,
  /\.(map|snap)$/,
  /(^|\/)(dist|build|out|coverage|\.next|\.nuxt)\//,
];

export function isLowSignalFile(filePath: string): boolean {
  return LOW_SIGNAL_PATTERNS.some((re) => re.test(filePath));
}

/**
 * 전체 diff를 파일 단위로 분할
 */
export function splitDiffByFile(fullDiff: string): FileDiff[] {
  if (!fullDiff) return [];
  const rawChunks = fullDiff.split(/(?=^diff --git )/m).filter((chunk) => chunk.trim());
  return rawChunks.map((chunk) => {
    const match = chunk.match(/^diff --git a\/(.+?) b\/(.+?)(?:\r?\n|$)/m);
    let fileName = 'unknown';
    if (match) {
      fileName = match[2] !== '/dev/null' && match[2] !== 'dev/null' ? match[2] : match[1];
    }
    return { file: fileName, diff: chunk.trim() };
  });
}

function summarizeOmitted(fileDiff: FileDiff, reason: string): string {
  const header = fileDiff.diff.split(/\r?\n/)[0];
  const lines = fileDiff.diff.split(/\r?\n/);
  const added = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length;
  const removed = lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).length;
  return `${header}\n... (${reason}: +${added} -${removed} lines, content omitted)`;
}

function truncateChunk(text: string, limit: number): string {
  if (text.length <= limit) return text;
  // 줄 중간에서 끊기지 않도록 마지막 줄바꿈 위치에서 자름
  const cut = text.lastIndexOf('\n', limit);
  const end = cut > limit * 0.5 ? cut : limit;
  return `${text.slice(0, end)}\n... (${text.length - end} more chars truncated)`;
}

/**
 * 프롬프트에 넣을 diff를 용량(budget) 안에서 구성
 * - lock/빌드 산출물은 통계만 남기고 본문 생략
 * - 남은 용량은 파일별로 공평하게 분배 (작은 파일은 온전히, 큰 파일만 잘림)
 *   → 앞쪽의 큰 파일 하나가 전체 용량을 차지해 뒤 파일들이 누락되는 문제 방지
 */
export function buildDiffForPrompt(fullDiff: string, budget: number): string {
  const files = splitDiffByFile(fullDiff);
  if (files.length === 0) {
    return truncateChunk(fullDiff || '', budget);
  }

  const parts: string[] = files.map((f) =>
    isLowSignalFile(f.file) ? summarizeOmitted(f, 'generated/lock file') : f.diff
  );

  const total = parts.reduce((sum, p) => sum + p.length + 1, 0);
  if (total <= budget) {
    return parts.join('\n');
  }

  // Water-filling: 작은 파일부터 필요한 만큼 할당하고 남는 용량을 큰 파일에 균등 분배
  const order = parts.map((p, i) => ({ i, len: p.length })).sort((a, b) => a.len - b.len);
  const limits = new Array<number>(parts.length).fill(0);
  let remaining = budget;
  order.forEach((item, k) => {
    const share = Math.floor(remaining / (order.length - k));
    const take = Math.min(item.len, Math.max(share, 0));
    limits[item.i] = take;
    remaining -= take;
  });

  return parts
    .map((p, i) => {
      if (limits[i] >= p.length) return p;
      // 최소한 파일 헤더는 남김
      if (limits[i] < 200) return summarizeOmitted(files[i], 'truncated for size');
      return truncateChunk(p, limits[i]);
    })
    .join('\n');
}

/**
 * 작은 파일 diff들을 묶어 AI 호출(프로세스 실행) 횟수를 줄임
 * - 순서를 유지하며 누적 길이가 maxChars를 넘기 전까지 한 묶음으로 병합
 * - 단일 파일이 maxChars보다 크면 단독 묶음
 */
export function groupFileDiffs(files: FileDiff[], maxChars: number): FileDiff[] {
  const groups: FileDiff[] = [];
  let names: string[] = [];
  let diffs: string[] = [];
  let size = 0;

  const flush = () => {
    if (diffs.length === 0) return;
    groups.push({ file: names.join(', '), diff: diffs.join('\n') });
    names = [];
    diffs = [];
    size = 0;
  };

  for (const f of files) {
    if (size > 0 && size + f.diff.length > maxChars) flush();
    names.push(f.file);
    diffs.push(f.diff);
    size += f.diff.length + 1;
  }
  flush();
  return groups;
}
