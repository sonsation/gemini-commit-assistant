export type Language = 'ko' | 'en';
export type Provider = 'agy' | 'claude';
export type ReviewLevel = 'light' | 'standard' | 'strict';

export interface Config {
  language: Language;
  model?: string;
  provider?: Provider;
  reviewLevel?: ReviewLevel;
  /** AI CLI 응답 대기 시간(초). 초과 시 프로세스를 종료하고 에디터로 대체 */
  timeoutSeconds?: number;
  /** 병렬 리뷰 시 동시에 실행할 AI CLI 프로세스 수 (기본 3) */
  reviewConcurrency?: number;
}

export interface GitChangeStats {
  added: number;
  modified: number;
  deleted: number;
}

export interface FileDiff {
  file: string;
  diff: string;
}

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: string;
  staged: boolean;
  unstaged: boolean;
}

export interface ReviewResult {
  level: ReviewLevel;
  rawReport: string;
  commitSummary: string;
  hasIssues: boolean;
  hasCritical: boolean;
}
