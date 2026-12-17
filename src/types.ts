export type Language = 'ko' | 'en';
export type Provider = 'agy' | 'claude';
export type ReviewLevel = 'light' | 'standard' | 'strict';
/**
 * 커밋 메시지 스타일
 * - detailed: 제목 + 변경 이유 요약 + 파일별 다중 항목 + BREAKING CHANGE (기본)
 * - simple: 제목 + 파일별 한 줄 설명
 * - oneline: 제목 한 줄만
 */
export type MessageStyle = 'detailed' | 'simple' | 'oneline';
export const MESSAGE_STYLES: MessageStyle[] = ['detailed', 'simple', 'oneline'];
export const DEFAULT_MESSAGE_STYLE: MessageStyle = 'detailed';

export interface Config {
  language: Language;
  model?: string;
  provider?: Provider;
  reviewLevel?: ReviewLevel;
  /** AI CLI 응답 대기 시간(초). 초과 시 프로세스를 종료하고 에디터로 대체 */
  timeoutSeconds?: number;
  /** 병렬 리뷰 시 동시에 실행할 AI CLI 프로세스 수 (기본 3) */
  reviewConcurrency?: number;
  /** 스타일 참고용으로 프롬프트에 넣을 최근 커밋 제목 수 (0이면 비활성, 기본 10) */
  recentCommits?: number;
  /** 커밋 제목 최대 길이 (초과 시 경고, 기본 72) */
  titleMaxLength?: number;
  /** 커밋 메시지 형식 (기본 detailed) */
  messageStyle?: MessageStyle;
  /** 실행 시 새 버전 확인 여부 (기본 true) */
  updateCheck?: boolean;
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
