import { MessageStyle, ReviewLevel, ReviewResult } from './types';

const HANJA_REGEX = /[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/;

/**
 * 문자열에 한자(CJK Ideographs)가 포함되어 있는지 확인
 */
export function containsHanja(text: string): boolean {
  return HANJA_REGEX.test(text);
}

/** 커밋 제목 권장 최대 길이 (git 관례상 72자 초과 시 여러 도구에서 잘려 보임) */
export const DEFAULT_TITLE_MAX_LENGTH = 72;

/**
 * 커밋 메시지 제목(첫 줄)의 길이가 제한을 넘는지 검사
 * (한글 등 멀티바이트 문자도 1자로 계산)
 */
export function checkTitleLength(
  message: string,
  maxLength = DEFAULT_TITLE_MAX_LENGTH
): { title: string; length: number; tooLong: boolean } {
  const title = (message.split(/\r?\n/)[0] || '').trim();
  const length = [...title].length;
  return { title, length, tooLong: length > maxLength };
}

/**
 * AI가 생성한 원본 메시지를 Conventional Commits 서식으로 정제
 */
export function formatCommitMessage(
  rawMessage: string,
  issueKey?: string | null,
  reviewSummary?: string | null,
  style: MessageStyle = 'simple'
): string {
  if (style === 'detailed') {
    return formatRichCommitMessage(rawMessage, issueKey, reviewSummary);
  }
  if (style === 'oneline') {
    return formatOnelineCommitMessage(rawMessage, issueKey, reviewSummary);
  }

  // 1. 앞뒤 따옴표, 백틱, 코드블록 펜스, CLI 잔여 로그 정리
  let cleaned = rawMessage
    .trim()
    .replace(/^```(?:[a-zA-Z]+)?\r?\n/, '')
    .replace(/\r?\n```$/, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/^Loaded cached credentials\.?/g, '')
    .trim();

  // 2. 줄 단위 분리 및 빈 줄/코드블록 펜스 제거
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^```(?:[a-zA-Z]+)?$/, '').trim())
    .filter(Boolean);
  if (lines.length === 0) return '';

  const conventionalTitleRegex = /^(?:\[[^\]]+\]\s*)?(?:feat|fix|refactor|style|docs|test|perf|chore|build|ci|revert)(?:\([^)]+\))?!?:\s*\S/i;
  const genericTitleRegex = /^[a-zA-Z]+(\([^)]+\))?!?:\s*\S/;
  const fileRegex = /^([^\s:\0-\x1f]+(?:\.[a-zA-Z0-9_-]+|\/)|Dockerfile|Makefile|LICENSE|README|CHANGELOG[^\s:]*):/iu;

  const stripMarkdownWrapper = (s: string) =>
    s.replace(/^[*_`]+|[*_`]+$/g, '').trim();

  // Conventional Commit 제목 줄을 먼저 탐색 (앞선 모델 서론/추론 문구 스킵)
  let titleIdx = lines.findIndex((l) => {
    const plain = stripMarkdownWrapper(l);
    return conventionalTitleRegex.test(plain) && !fileRegex.test(plain);
  });

  if (titleIdx === -1) {
    titleIdx = lines.findIndex((l) => {
      const plain = stripMarkdownWrapper(l);
      return genericTitleRegex.test(plain) && !fileRegex.test(plain);
    });
  }

  let title = '';
  const bodyFiles: string[] = [];
  const otherLines: string[] = [];

  const startIndex = titleIdx !== -1 ? titleIdx : 0;

  for (let i = startIndex; i < lines.length; i++) {
    const line = lines[i];
    const plainLine = stripMarkdownWrapper(line);
    const lineWithoutBullet = plainLine.replace(/^[-*•]\s+/, '');

    if (i === titleIdx && !title) {
      title = plainLine;
      continue;
    }

    if (fileRegex.test(lineWithoutBullet)) {
      bodyFiles.push(lineWithoutBullet);
      continue;
    }

    if (title) {
      otherLines.push(line);
    } else {
      title = plainLine;
    }
  }

  // 브랜치 이슈 키가 감지되었는데 타이틀에 누락되어 있다면 자동으로 접두사 부착
  if (issueKey && title && !title.includes(issueKey)) {
    title = `[${issueKey}] ${title}`;
  }

  // 서식 조합: 타이틀 + 2칸 줄바꿈 + 파일 목록(각 2칸 줄바꿈)
  const result: string[] = [title];

  if (bodyFiles.length > 0) {
    result.push(''); // blank line 1
    result.push(''); // blank line 2
    result.push(bodyFiles.join('\n\n\n'));
  } else if (otherLines.length > 0) {
    result.push('');
    result.push('');
    result.push(otherLines.join('\n\n'));
  }

  let formatted = result.join('\n').trim();

  // 리뷰 요약이 있고 아직 커밋 본문에 포함되어 있지 않다면 하단에 추가
  if (reviewSummary && !formatted.includes(reviewSummary.split('\n')[0])) {
    formatted = `${formatted}\n\n\n${reviewSummary.trim()}`;
  }

  return formatted;
}

const CONVENTIONAL_TITLE_REGEX =
  /^(?:\[[^\]]+\]\s*)?(?:feat|fix|refactor|style|docs|test|perf|chore|build|ci|revert)(?:\([^)]+\))?!?:\s*\S/i;
const GENERIC_TITLE_REGEX = /^[a-zA-Z]+(\([^)]+\))?!?:\s*\S/;
/** "path:" 또는 "path: 설명" 형태의 파일 줄 */
const FILE_LINE_REGEX =
  /^`?([^\s:`\0-\x1f]+(?:\.[a-zA-Z0-9_-]+|\/)|Dockerfile|Makefile|LICENSE|README|CHANGELOG[^\s:]*)`?:(?:\s+(.*))?$/iu;
const FOOTER_REGEX = /^(BREAKING[ -]CHANGE|Refs?|Closes|Fixes|Resolves|Co-authored-by|Reviewed-by)(?::|\s#)\s*\S/i;
const BULLET_REGEX = /^\s*[-*•]\s+/;

function cleanRawResponse(raw: string): string[] {
  return raw
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/^Loaded cached credentials\.?/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+$/, ''))
    .filter((l) => !/^\s*```/.test(l));
}

function stripEmphasis(s: string): string {
  return s.replace(/^[*_]+|[*_]+$/g, '').trim();
}

/**
 * 제목 한 줄(oneline) 형식으로 정제 — 모델이 본문을 덧붙여도 제목만 사용
 * (사전 리뷰를 실행한 경우에만 리뷰 요약을 본문으로 덧붙임)
 */
export function formatOnelineCommitMessage(
  rawMessage: string,
  issueKey?: string | null,
  reviewSummary?: string | null
): string {
  const trimmed = cleanRawResponse(rawMessage).map((l) => stripEmphasis(l.trim().replace(BULLET_REGEX, '')));
  let title =
    trimmed.find((l) => CONVENTIONAL_TITLE_REGEX.test(l) && !FILE_LINE_REGEX.test(l)) ||
    trimmed.find((l) => GENERIC_TITLE_REGEX.test(l) && !FILE_LINE_REGEX.test(l)) ||
    trimmed.find(Boolean) ||
    '';
  if (!title) return '';
  if (issueKey && !title.includes(issueKey)) {
    title = `[${issueKey}] ${title}`;
  }
  return reviewSummary ? `${title}\n\n${reviewSummary.trim()}` : title;
}

/**
 * 풍부한(detailed) 형식으로 정제
 * 제목 / 요약 단락 / 파일별 항목(1개면 한 줄, 여러 개면 목록) / footer(BREAKING CHANGE 등) / 리뷰 요약
 */
export function formatRichCommitMessage(
  rawMessage: string,
  issueKey?: string | null,
  reviewSummary?: string | null
): string {
  const lines = cleanRawResponse(rawMessage);
  const trimmed = lines.map((l) => stripEmphasis(l.trim()));

  let titleIdx = trimmed.findIndex((l) => CONVENTIONAL_TITLE_REGEX.test(l) && !FILE_LINE_REGEX.test(l));
  if (titleIdx === -1) {
    titleIdx = trimmed.findIndex((l) => GENERIC_TITLE_REGEX.test(l) && !FILE_LINE_REGEX.test(l));
  }
  if (titleIdx === -1) titleIdx = trimmed.findIndex(Boolean);
  if (titleIdx === -1) return '';

  let title = trimmed[titleIdx];
  const summary: string[] = [];
  const sections: { file: string; items: string[] }[] = [];
  const footers: string[] = [];
  let current: { file: string; items: string[] } | null = null;
  const reviewFirstLine = reviewSummary ? reviewSummary.split('\n')[0].trim() : null;
  let inReviewBlock = false;

  for (let i = titleIdx + 1; i < trimmed.length; i++) {
    const line = trimmed[i];
    if (!line) {
      inReviewBlock = false;
      continue;
    }
    // AI가 리뷰 요약을 그대로 출력한 경우 — 아래에서 원본으로 다시 붙이므로 건너뜀
    if (reviewFirstLine && line === reviewFirstLine) {
      inReviewBlock = true;
      continue;
    }
    if (inReviewBlock) continue;

    if (FOOTER_REGEX.test(line)) {
      footers.push(line);
      current = null;
      continue;
    }

    const isBullet = BULLET_REGEX.test(line);
    const content = stripEmphasis(line.replace(BULLET_REGEX, ''));
    const fileMatch = content.match(FILE_LINE_REGEX);

    if (fileMatch) {
      // "- path: 설명" 처럼 목록 안의 파일 줄도 새 섹션으로 취급
      current = { file: fileMatch[1], items: [] };
      sections.push(current);
      if (fileMatch[2]) current.items.push(fileMatch[2].trim());
      continue;
    }

    if (current) {
      current.items.push(content);
    } else if (isBullet) {
      summary.push(`- ${content}`);
    } else {
      summary.push(content);
    }
  }

  if (issueKey && title && !title.includes(issueKey)) {
    title = `[${issueKey}] ${title}`;
  }

  const blocks: string[] = [title];
  if (summary.length > 0) blocks.push(summary.join('\n'));
  for (const section of sections) {
    if (section.items.length === 0) continue;
    if (section.items.length === 1) {
      blocks.push(`${section.file}: ${section.items[0]}`);
    } else {
      blocks.push(`${section.file}:\n${section.items.map((it) => `- ${it}`).join('\n')}`);
    }
  }
  if (footers.length > 0) blocks.push(footers.join('\n'));
  if (reviewSummary) blocks.push(reviewSummary.trim());

  return blocks.join('\n\n');
}

/**
 * AI 점검 원본 출력을 터미널 리포트와 커밋 요약으로 파싱
 */
export function parseReviewOutput(raw: string, level: ReviewLevel): ReviewResult {
  const cleaned = raw.trim().replace(/^["'`]+|["'`]+$/g, '').trim();

  let reportPart = '';
  let summaryPart = '';

  const reportIdx = cleaned.indexOf('REPORT:');
  const summaryIdx = cleaned.indexOf('SUMMARY:');

  if (reportIdx !== -1 && summaryIdx !== -1 && summaryIdx > reportIdx) {
    reportPart = cleaned.slice(reportIdx + 7, summaryIdx).trim();
    summaryPart = cleaned.slice(summaryIdx + 8).trim();
  } else if (reportIdx !== -1) {
    reportPart = cleaned.slice(reportIdx + 7).trim();
  } else if (summaryIdx !== -1) {
    reportPart = cleaned.slice(0, summaryIdx).trim();
    summaryPart = cleaned.slice(summaryIdx + 8).trim();
  } else {
    reportPart = cleaned;
  }

  const hasCritical = /🚨|\[Critical\]|CRITICAL/i.test(reportPart);
  const isAllClear = /✅|ALL_CLEAR/i.test(reportPart) && !hasCritical && !/⚠️|\[Warning\]/i.test(reportPart);
  const hasIssues = !isAllClear && (/🚨|⚠️|💡|\[Critical\]|\[Warning\]|\[Suggestion\]/i.test(reportPart));

  // 커밋용 요약 블록 생성
  let commitSummary = `[Review: ${level}]`;
  if (summaryPart) {
    const summaryLines = summaryPart
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/^[-*•]\s*/, ''))
      .filter(Boolean);
    if (summaryLines.length > 0) {
      commitSummary += '\n' + summaryLines.map((l) => `- ${l}`).join('\n');
    } else {
      commitSummary += hasIssues
        ? '\n- Quality: Issues noted during pre-commit inspection'
        : '\n- Verification: All checks passed';
    }
  } else {
    commitSummary += hasIssues
      ? '\n- Quality: Issues noted during pre-commit inspection'
      : '\n- Verification: All checks passed';
  }

  return {
    level,
    rawReport: reportPart || cleaned,
    commitSummary,
    hasIssues,
    hasCritical,
  };
}

/**
 * 병렬 분석된 개별 파일 리뷰 결과들을 하나의 종합 리포트로 병합
 */
export function mergeReviewResults(results: ReviewResult[], level: ReviewLevel): ReviewResult {
  if (results.length === 0) {
    return {
      level,
      rawReport: '✅ ALL_CLEAR',
      commitSummary: `[Review: ${level}]\n- Verification: All checks passed`,
      hasIssues: false,
      hasCritical: false,
    };
  }

  const reports: string[] = [];
  const summaries: string[] = [];
  let hasCritical = false;
  let hasIssues = false;

  for (const res of results) {
    if (res.hasCritical) hasCritical = true;
    if (res.hasIssues) hasIssues = true;

    // ALL_CLEAR가 아닌 이슈가 있는 리포트 수집
    if (!/✅|ALL_CLEAR/i.test(res.rawReport)) {
      reports.push(res.rawReport);
    }

    // 커밋용 요약 라인들 수집
    const lines = res.commitSummary.split(/\r?\n/).slice(1);
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed && !summaries.includes(trimmed)) {
        summaries.push(trimmed);
      }
    }
  }

  let finalReport = '';
  if (reports.length > 0) {
    finalReport = reports.join('\n\n');
  } else {
    finalReport = '✅ ALL_CLEAR: 모든 변경사항이 점검을 통과했습니다.';
  }

  let finalSummary = `[Review: ${level}]`;
  if (summaries.length > 0) {
    finalSummary += '\n' + summaries.slice(0, 5).join('\n');
  } else {
    finalSummary += hasIssues
      ? '\n- Quality: Issues noted during pre-commit review'
      : '\n- Verification: All checks passed';
  }

  return {
    level,
    rawReport: finalReport,
    commitSummary: finalSummary,
    hasIssues,
    hasCritical,
  };
}
