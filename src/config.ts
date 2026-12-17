import fs from 'fs';
import path from 'path';
import os from 'os';
import { Config, Language, MESSAGE_STYLES, MessageStyle, Provider, ReviewLevel } from './types';
import { interactiveMenu, c } from './ui';
import { t } from './i18n';

export const GLOBAL_CONFIG_FILE = path.join(os.homedir(), '.gemini-commit-config.json');
export const LOCAL_CONFIG_FILE = path.resolve(process.cwd(), '.aicrc');

function readJsonFile<T>(filePath: string): T | null {
  try {
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
      return JSON.parse(content) as T;
    }
  } catch {
    // 파싱 오류 무시
  }
  return null;
}

function writeJsonFile(filePath: string, data: Record<string, unknown>): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

/**
 * Provider와 Model 간의 호환성 검증 (불일치 시 모델 초기화)
 */
export function sanitizeModelForProvider(provider: Provider, model?: string): string | undefined {
  if (!model) return undefined;
  if (provider === 'claude') {
    if (model.toLowerCase().includes('gemini')) return undefined;
  } else if (provider === 'agy') {
    const lower = model.toLowerCase();
    if (
      lower.includes('claude') ||
      lower === 'opus' ||
      lower === 'sonnet' ||
      lower === 'haiku' ||
      lower === 'fable'
    ) {
      return undefined;
    }
  }
  return model;
}

/**
 * 설정 불러오기 (로컬 설정이 글로벌 설정을 오버라이드)
 */
export function loadConfig(providerOverride?: Provider): Config {
  const global = readJsonFile<Partial<Config>>(GLOBAL_CONFIG_FILE) || {};
  const local = readJsonFile<Partial<Config>>(LOCAL_CONFIG_FILE) || {};

  let language: Language = local.language || global.language || 'ko';
  let provider: Provider = global.provider || 'agy';
  let model: string | undefined = global.model;
  let reviewLevel: ReviewLevel = local.reviewLevel || global.reviewLevel || 'standard';

  // 로컬 provider가 명시되었을 때
  if (local.provider) {
    if (local.provider !== global.provider && !local.model) {
      // 로컬과 글로벌 provider가 다른데 로컬 모델이 없으면 글로벌 모델 상속 차단
      model = undefined;
    }
    provider = local.provider;
  }

  // 로컬 모델이 명시되었으면 적용
  if (local.model !== undefined) {
    model = local.model || undefined;
  }

  // CLI 플래그 오버라이드
  if (providerOverride) {
    if (providerOverride !== provider) {
      model = undefined;
    }
    provider = providerOverride;
  }

  // 모델-제공자 호환성 보정
  model = sanitizeModelForProvider(provider, model);

  const timeoutSeconds = positiveNumber(local.timeoutSeconds) ?? positiveNumber(global.timeoutSeconds);

  const reviewConcurrency = positiveNumber(local.reviewConcurrency) ?? positiveNumber(global.reviewConcurrency);

  const recentCommits = nonNegativeInt(local.recentCommits) ?? nonNegativeInt(global.recentCommits);

  const titleMaxLength = positiveNumber(local.titleMaxLength) ?? positiveNumber(global.titleMaxLength);
  const messageStyle = messageStyleValue(local.messageStyle) ?? messageStyleValue(global.messageStyle);

  return {
    language,
    provider,
    model,
    reviewLevel,
    timeoutSeconds,
    reviewConcurrency,
    recentCommits,
    titleMaxLength,
    messageStyle,
    updateCheck: typeof local.updateCheck === 'boolean' ? local.updateCheck : global.updateCheck,
  };
}

function messageStyleValue(value: unknown): MessageStyle | undefined {
  return MESSAGE_STYLES.includes(value as MessageStyle) ? (value as MessageStyle) : undefined;
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * 설정 저장
 */
export function saveConfig(
  target: 'global' | 'local',
  settings: {
    language: Language;
    provider?: Provider;
    model?: string;
    reviewLevel?: ReviewLevel;
    messageStyle?: MessageStyle;
  }
): void {
  const filePath = target === 'global' ? GLOBAL_CONFIG_FILE : LOCAL_CONFIG_FILE;
  // 대화형 설정에서 다루지 않는 키(timeoutSeconds 등)는 보존
  const existing = readJsonFile<Record<string, unknown>>(filePath) || {};
  const payload: Record<string, unknown> = {
    ...existing,
    language: settings.language,
  };
  delete payload.model;
  if (settings.provider) payload.provider = settings.provider;
  if (settings.model) payload.model = settings.model;
  if (settings.reviewLevel) payload.reviewLevel = settings.reviewLevel;
  if (settings.messageStyle) payload.messageStyle = settings.messageStyle;

  writeJsonFile(filePath, payload);
}

/**
 * 최초 실행 대화형 설정
 */
export async function runFirstTimeSetup(): Promise<Config> {
  console.log(`${c.magenta}🎉 Welcome to AI Commit Assistant!${c.reset}`);
  console.log(`${c.blue}============================================================${c.reset}`);
  console.log(`${c.bold}First-time setup${c.reset}`);
  console.log(`${c.blue}============================================================${c.reset}\n`);

  const langIdx = await interactiveMenu(
    'Please select your preferred language for UI and commit messages:',
    ['한국어 (Korean)', 'English'],
    0
  );
  const language: Language = langIdx === 0 ? 'ko' : 'en';

  console.log('');
  const providerIdx = await interactiveMenu(
    'Which AI CLI should generate your commit messages? / 어떤 AI CLI를 사용할까요?',
    ['agy (Antigravity / Gemini)', 'claude (Claude Code)'],
    0
  );
  const provider: Provider = providerIdx === 0 ? 'agy' : 'claude';

  saveConfig('global', { language, provider });

  const label = language === 'ko' ? '한국어' : 'English';
  console.log(`\n${c.green}✅ ${label} / AI CLI: ${provider}${c.reset}`);

  return { language, provider };
}
