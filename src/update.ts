import fs from 'fs';
import https from 'https';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';

/** 업데이트를 받아오는 GitHub 저장소 */
export const UPDATE_REPO = 'sonsation/gemini-commit-assistant';
const LATEST_RELEASE_API = `https://api.github.com/repos/${UPDATE_REPO}/releases/latest`;
export const RELEASES_PAGE = `https://github.com/${UPDATE_REPO}/releases`;

/** 새 버전 확인 결과 캐시 (매 실행마다 GitHub API를 호출하지 않도록) */
const UPDATE_CACHE_FILE = path.join(os.homedir(), '.gemini-commit-update.json');
const CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

export interface ReleaseInfo {
  version: string;
  tagName: string;
  notes: string;
  htmlUrl: string;
  /** 릴리스에 첨부된 npm 패키지(.tgz) 다운로드 URL */
  packageUrl: string | null;
}

/**
 * 설치된 패키지 버전 (dist/cli.js 기준 상위 폴더의 package.json)
 */
export function getCurrentVersion(): string {
  const candidates = [path.join(__dirname, '..', 'package.json'), path.join(__dirname, 'package.json')];
  for (const file of candidates) {
    try {
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (pkg && pkg.name === 'gemini-commit-assistant' && typeof pkg.version === 'string') {
        return pkg.version;
      }
    } catch {
      // 다음 후보 확인
    }
  }
  return '0.0.0';
}

/**
 * 버전 비교 (a > b 이면 양수). "v" 접두사 허용, 정식 버전이 pre-release보다 높음
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [core, pre] = v.trim().replace(/^v/i, '').split('-', 2);
    const nums = core.split('.').map((n) => parseInt(n, 10) || 0);
    while (nums.length < 3) nums.push(0);
    return { nums, pre: pre ?? null };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if (pa.nums[i] !== pb.nums[i]) return pa.nums[i] - pb.nums[i];
  }
  if (pa.pre === pb.pre) return 0;
  if (pa.pre === null) return 1;
  if (pb.pre === null) return -1;
  return pa.pre.localeCompare(pb.pre, undefined, { numeric: true });
}

function getJson(url: string, timeoutMs: number): Promise<{ status: number; body: unknown } | null> {
  return new Promise((resolve) => {
    const req = https.get(
      url,
      {
        headers: {
          'User-Agent': 'gemini-commit-assistant',
          Accept: 'application/vnd.github+json',
        },
        timeout: timeoutMs,
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          data += chunk;
        });
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: null });
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
  });
}

/**
 * GitHub 최신 릴리스 조회
 * - 'none': 릴리스가 아직 없음 / null: 네트워크 오류 등으로 확인 실패
 */
export async function fetchLatestRelease(timeoutMs = 10000): Promise<ReleaseInfo | 'none' | null> {
  const res = await getJson(LATEST_RELEASE_API, timeoutMs);
  if (!res) return null;
  if (res.status === 404) return 'none';
  if (res.status !== 200 || !res.body || typeof res.body !== 'object') return null;

  const body = res.body as {
    tag_name?: string;
    body?: string;
    html_url?: string;
    assets?: { name?: string; browser_download_url?: string }[];
  };
  if (!body.tag_name) return null;

  const asset = (body.assets || []).find((a) => a.name && a.name.endsWith('.tgz') && a.browser_download_url);
  return {
    version: body.tag_name.replace(/^v/i, ''),
    tagName: body.tag_name,
    notes: (body.body || '').trim(),
    htmlUrl: body.html_url || RELEASES_PAGE,
    packageUrl: asset?.browser_download_url ?? null,
  };
}

interface UpdateCache {
  checkedAt: number;
  latestVersion: string | null;
}

function readCache(): UpdateCache | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(UPDATE_CACHE_FILE, 'utf8'));
    if (parsed && typeof parsed.checkedAt === 'number') return parsed as UpdateCache;
  } catch {
    // 캐시 없음
  }
  return null;
}

function writeCache(cache: UpdateCache): void {
  try {
    fs.writeFileSync(UPDATE_CACHE_FILE, JSON.stringify(cache) + '\n', 'utf8');
  } catch {
    // 캐시 저장 실패는 무시
  }
}

/**
 * 실행 시 새 버전 알림용 확인 (12시간에 한 번만 GitHub에 질의, 실패해도 조용히 넘어감)
 * @returns 현재보다 새로운 버전이 있으면 그 버전, 없으면 null
 */
export async function checkForNewerVersion(timeoutMs = 1500): Promise<string | null> {
  const current = getCurrentVersion();
  let cache = readCache();

  if (!cache || Date.now() - cache.checkedAt > CHECK_INTERVAL_MS) {
    const latest = await fetchLatestRelease(timeoutMs);
    if (latest === null) {
      // 네트워크 실패 시 기존 캐시 값으로 판단
    } else {
      cache = { checkedAt: Date.now(), latestVersion: latest === 'none' ? null : latest.version };
      writeCache(cache);
    }
  }

  const latestVersion = cache?.latestVersion;
  if (latestVersion && compareVersions(latestVersion, current) > 0) {
    return latestVersion;
  }
  return null;
}

/** 업데이트 완료 후 캐시를 최신 상태로 기록 */
export function markUpdated(version: string): void {
  writeCache({ checkedAt: Date.now(), latestVersion: version });
}

/**
 * 릴리스 패키지(.tgz)를 npm으로 전역 설치
 */
export function installReleasePackage(packageUrl: string): { ok: boolean; permissionDenied: boolean } {
  const res = spawnSync('npm', ['install', '-g', packageUrl], {
    stdio: ['inherit', 'inherit', 'pipe'],
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  const stderr = res.stderr || '';
  if (stderr) process.stderr.write(stderr);
  return {
    ok: res.status === 0,
    permissionDenied: /EACCES|EPERM|permission denied/i.test(stderr),
  };
}
