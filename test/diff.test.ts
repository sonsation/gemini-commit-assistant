import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiffForPrompt, groupFileDiffs, isLowSignalFile, splitDiffByFile } from '../src/diff';

const fileDiff = (name: string, lines: number, prefix = '+line') =>
  `diff --git a/${name} b/${name}\n` + Array.from({ length: lines }, (_, i) => `${prefix} ${i}`).join('\n');

test('isLowSignalFile', () => {
  assert.equal(isLowSignalFile('package-lock.json'), true);
  assert.equal(isLowSignalFile('apps/web/pnpm-lock.yaml'), true);
  assert.equal(isLowSignalFile('dist/cli.js'), true);
  assert.equal(isLowSignalFile('public/app.min.js'), true);
  assert.equal(isLowSignalFile('src/cli.ts'), false);
  assert.equal(isLowSignalFile('src/distance.ts'), false);
});

test('splitDiffByFile: 파일명 추출', () => {
  const diff = [fileDiff('src/a.ts', 2), fileDiff('src/b c.ts', 1)].join('\n');
  const files = splitDiffByFile(diff);
  assert.deepEqual(
    files.map((f) => f.file),
    ['src/a.ts', 'src/b c.ts']
  );
});

test('buildDiffForPrompt: 용량 이내면 lock 파일만 요약', () => {
  const diff = [fileDiff('src/a.ts', 3), fileDiff('package-lock.json', 50)].join('\n');
  const out = buildDiffForPrompt(diff, 100000);
  assert.ok(out.includes('+line 2'));
  assert.ok(!out.includes('+line 49'));
  assert.ok(out.includes('generated/lock file: +50 -0 lines'));
});

test('buildDiffForPrompt: 큰 파일 하나가 작은 파일을 밀어내지 않음', () => {
  const diff = [fileDiff('src/big.ts', 5000), fileDiff('src/small.ts', 2, '-old')].join('\n');
  const out = buildDiffForPrompt(diff, 4000);
  assert.ok(out.length < 4500, `length ${out.length}`);
  assert.ok(out.includes('diff --git a/src/small.ts'));
  assert.ok(out.includes('-old 1'));
  assert.ok(out.includes('more chars truncated'));
});

test('buildDiffForPrompt: 파일 헤더가 없는 입력은 단순 절삭', () => {
  const out = buildDiffForPrompt('x'.repeat(500), 100);
  assert.ok(out.startsWith('x'.repeat(100)));
});

test('groupFileDiffs: 순서를 유지하며 용량 단위로 병합', () => {
  const files = [
    { file: 'a', diff: 'a'.repeat(40) },
    { file: 'b', diff: 'b'.repeat(40) },
    { file: 'c', diff: 'c'.repeat(200) },
    { file: 'd', diff: 'd'.repeat(10) },
  ];
  const groups = groupFileDiffs(files, 100);
  assert.deepEqual(
    groups.map((g) => g.file),
    ['a, b', 'c', 'd']
  );
});
