import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCommitMessage,
  parseReviewOutput,
  mergeReviewResults,
  containsHanja,
  checkTitleLength,
} from '../src/parser';

test('formatCommitMessage: 서론을 건너뛰고 제목과 파일 본문을 정리', () => {
  const raw = [
    'Here is the commit message:',
    '```',
    'feat: 로그인 기능 추가',
    '',
    '- src/auth.ts: 토큰 검증 로직 추가',
    'src/ui/Login.vue: 로그인 폼 추가',
    '```',
  ].join('\n');
  const out = formatCommitMessage(raw);
  assert.equal(
    out,
    'feat: 로그인 기능 추가\n\n\nsrc/auth.ts: 토큰 검증 로직 추가\n\n\nsrc/ui/Login.vue: 로그인 폼 추가'
  );
});

test('formatCommitMessage: 이슈 키가 없으면 제목 앞에 부착', () => {
  const out = formatCommitMessage('fix: 버그 수정', 'PROJ-12');
  assert.equal(out.split('\n')[0], '[PROJ-12] fix: 버그 수정');
});

test('formatCommitMessage: 이미 이슈 키가 있으면 중복 부착하지 않음', () => {
  const out = formatCommitMessage('fix(PROJ-12): 버그 수정', 'PROJ-12');
  assert.equal(out.split('\n')[0], 'fix(PROJ-12): 버그 수정');
});

test('formatCommitMessage: 리뷰 요약을 본문 끝에 추가', () => {
  const summary = '[Review: light]\n- Verification: All checks passed';
  const out = formatCommitMessage('docs: README 갱신\n\nREADME.md: 사용법 추가', null, summary);
  assert.ok(out.endsWith(`\n\n\n${summary}`));
});

test('formatCommitMessage: 따옴표로 감싼 응답 정리', () => {
  assert.equal(formatCommitMessage('"chore: 의존성 정리"'), 'chore: 의존성 정리');
});

test('containsHanja', () => {
  assert.equal(containsHanja('기능 追加'), true);
  assert.equal(containsHanja('기능 추가 feat'), false);
});

test('checkTitleLength: 한글도 1자로 계산', () => {
  const ok = checkTitleLength('feat: 가나다\n\nbody', 10);
  assert.deepEqual(ok, { title: 'feat: 가나다', length: 9, tooLong: false });
  assert.equal(checkTitleLength('feat: 가나다라마', 10).tooLong, true);
});

test('parseReviewOutput: REPORT/SUMMARY 분리 및 심각도 판별', () => {
  const raw = 'REPORT:\n🚨 [Critical] (a.ts:3): 하드코딩된 키\nSUMMARY:\n- Security: 키 노출\n- Note: 수정 필요';
  const res = parseReviewOutput(raw, 'standard');
  assert.equal(res.hasCritical, true);
  assert.equal(res.hasIssues, true);
  assert.equal(res.rawReport, '🚨 [Critical] (a.ts:3): 하드코딩된 키');
  assert.equal(res.commitSummary, '[Review: standard]\n- Security: 키 노출\n- Note: 수정 필요');
});

test('parseReviewOutput: ALL_CLEAR', () => {
  const res = parseReviewOutput('REPORT:\n✅ ALL_CLEAR: No issues found.\nSUMMARY:\n- Security: Passed', 'light');
  assert.equal(res.hasCritical, false);
  assert.equal(res.hasIssues, false);
});

test('mergeReviewResults: 이슈 리포트만 모으고 요약 중복 제거', () => {
  const a = parseReviewOutput('REPORT:\n⚠️ [Warning] (a.ts): console.log\nSUMMARY:\n- Security: Passed', 'standard');
  const b = parseReviewOutput('REPORT:\n✅ ALL_CLEAR\nSUMMARY:\n- Security: Passed', 'standard');
  const merged = mergeReviewResults([a, b], 'standard');
  assert.equal(merged.hasIssues, true);
  assert.equal(merged.hasCritical, false);
  assert.equal(merged.rawReport, '⚠️ [Warning] (a.ts): console.log');
  assert.equal(merged.commitSummary, '[Review: standard]\n- Security: Passed');
});

test('mergeReviewResults: 빈 입력', () => {
  const merged = mergeReviewResults([], 'strict');
  assert.equal(merged.hasIssues, false);
});

test('formatCommitMessage(detailed): 요약·파일별 목록·footer 구성', () => {
  const raw = [
    'Here is your commit message:',
    '```',
    'feat: 토큰 기반 인증으로 전환',
    '',
    '세션 만료 문제로 JWT 인증으로 교체함.',
    '',
    '**src/auth.ts:**',
    '- JWT 발급 및 검증',
    '* 만료 토큰 갱신',
    '',
    '- `src/ui/Login.vue`: 오류 메시지 표시',
    '',
    'BREAKING CHANGE: /api/login 응답 형식 변경',
    '```',
  ].join('\n');
  const out = formatCommitMessage(raw, null, null, 'detailed');
  assert.equal(
    out,
    [
      'feat: 토큰 기반 인증으로 전환',
      '',
      '세션 만료 문제로 JWT 인증으로 교체함.',
      '',
      'src/auth.ts:\n- JWT 발급 및 검증\n- 만료 토큰 갱신',
      '',
      'src/ui/Login.vue: 오류 메시지 표시',
      '',
      'BREAKING CHANGE: /api/login 응답 형식 변경',
    ].join('\n')
  );
});

test('formatCommitMessage(detailed): 리뷰 요약 중복 없이 마지막에 추가하고 이슈 키 부착', () => {
  const summary = '[Review: light]\n- Security: Passed';
  const raw = 'fix: 버그 수정\n\nsrc/a.ts: null 체크 추가\n\n[Review: light]\n- Security: Passed';
  const out = formatCommitMessage(raw, 'PROJ-7', summary, 'detailed');
  assert.equal(out, `[PROJ-7] fix: 버그 수정\n\nsrc/a.ts: null 체크 추가\n\n${summary}`);
});

test('formatCommitMessage(detailed): 기존 한 줄 형식 응답도 그대로 수용', () => {
  const out = formatCommitMessage('docs: 문서 갱신\n\n\nREADME.md: 사용법 추가\n\n\nCHANGELOG.md: 변경 내역 추가', null, null, 'detailed');
  assert.equal(out, 'docs: 문서 갱신\n\nREADME.md: 사용법 추가\n\nCHANGELOG.md: 변경 내역 추가');
});

test('formatCommitMessage(oneline): 본문이 있어도 제목만 사용하고 이슈 키 부착', () => {
  const raw = 'Sure!\n```\nfeat: 인증 추가\n\nsrc/auth.ts: 토큰 검증\n```';
  assert.equal(formatCommitMessage(raw, 'PROJ-3', null, 'oneline'), '[PROJ-3] feat: 인증 추가');
});

test('formatCommitMessage(oneline): 리뷰 요약은 본문으로 덧붙임', () => {
  const summary = '[Review: light]\n- Security: Passed';
  assert.equal(formatCommitMessage('fix: 버그 수정', null, summary, 'oneline'), `fix: 버그 수정\n\n${summary}`);
});
