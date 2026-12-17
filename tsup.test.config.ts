import { defineConfig } from 'tsup';

// 단위 테스트 번들 설정 (npm run test:unit)
export default defineConfig({
  entry: ['test/*.test.ts'],
  outDir: '.test-dist',
  format: ['cjs'],
  target: 'node18',
  clean: true,
  silent: true,
  // node:test 처럼 node: 접두사가 필수인 내장 모듈 유지
  removeNodeProtocol: false,
});
