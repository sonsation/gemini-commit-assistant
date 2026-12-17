#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import os from 'os';
import { spawnSync } from 'child_process';

// 콘솔 및 하위 프로세스 UTF-8 인코딩 보장
if (process.platform === 'win32') {
  try {
    spawnSync('chcp.com', ['65001'], { stdio: 'ignore' });
  } catch {
    // 무시
  }
}

if (!process.env.LANG) process.env.LANG = 'C.UTF-8';
if (!process.env.LC_ALL) process.env.LC_ALL = 'C.UTF-8';
process.env.PYTHONIOENCODING = 'utf-8';
process.env.PYTHONUTF8 = '1';

import {
  loadConfig,
  saveConfig,
  runFirstTimeSetup,
  GLOBAL_CONFIG_FILE,
  LOCAL_CONFIG_FILE,
} from './config';
import {
  isInsideGitRepo,
  stageAll,
  getStagedDiff,
  getStagedNameStatus,
  getStagedStat,
  detectIssueKey,
  getChangeStats,
  commitWithMessage,
  commitWithFile,
  commitInteractive,
  setupGitAlias,
  unsetupGitAlias,
  getStagedFilesDiffList,
  getRecentCommitSubjects,
  getAmendDiffBase,
  installCommitMsgHook,
  uninstallCommitMsgHook,
  createIndexSnapshot,
  cleanupIndexSnapshot,
  getChangedFiles,
  applyFileSelection,
} from './git';
import { groupFileDiffs } from './diff';
import { expandShortFlags } from './args';
import {
  getCurrentVersion,
  compareVersions,
  checkForNewerVersion,
  fetchLatestRelease,
  installReleasePackage,
  markUpdated,
  RELEASES_PAGE,
} from './update';
import {
  executeAiCli,
  executeParallelAiCli,
  isCommandAvailable,
  fetchAvailableModels,
  getDiffBudget,
  killActiveAiProcesses,
  AiExecutionResult,
} from './ai';
import { createDetailedPrompt, createSimplePrompt, createReviewPrompt, createNoHanjaRetryPrompt } from './prompt';
import {
  formatCommitMessage,
  parseReviewOutput,
  mergeReviewResults,
  containsHanja,
  checkTitleLength,
  DEFAULT_TITLE_MAX_LENGTH,
} from './parser';
import { c, interactiveMenu, interactiveMultiSelect, MultiSelectOption, promptInput, Spinner } from './ui';
import { t } from './i18n';
import {
  Language,
  Provider,
  ReviewLevel,
  ReviewResult,
  ChangedFile,
  MessageStyle,
  MESSAGE_STYLES,
  DEFAULT_MESSAGE_STYLE,
} from './types';

/** 이 크기(문자 수)를 넘는 diff만 병렬 리뷰 */
const PARALLEL_REVIEW_THRESHOLD = 12000;
/** 병렬 리뷰 시 한 번의 AI 호출에 담을 최소 diff 크기 */
const MIN_REVIEW_BATCH_CHARS = 6000;

function formatChangedFileLabel(file: ChangedFile): string {
  const statusPadded = file.status.padEnd(2, ' ');
  let statusColor = c.yellow;
  if (file.status === '??' || file.status.startsWith('A')) {
    statusColor = c.green;
  } else if (file.status.includes('D')) {
    statusColor = c.red;
  } else if (file.status.startsWith('R') || file.status.startsWith('C')) {
    statusColor = c.cyan;
  }
  const displayPath = file.oldPath ? `${file.oldPath} -> ${file.path}` : file.path;
  return `${statusColor}${statusPadded}${c.reset} ${displayPath}`;
}

async function runInteractiveFileSelection(lang: Language): Promise<boolean> {
  const changedFiles = getChangedFiles();
  if (changedFiles.length === 0) {
    console.log(`${c.cyan}${t(lang, 'no_changes')}${c.reset}`);
    return false;
  }

  const options: MultiSelectOption[] = changedFiles.map((file) => ({
    label: formatChangedFileLabel(file),
    checked: file.staged,
  }));

  const selectedIndices = await interactiveMultiSelect(
    t(lang, 'select_files_prompt'),
    options,
    t(lang, 'select_files_help'),
    (sel, tot) => t(lang, 'select_files_count', String(sel), String(tot))
  );

  if (selectedIndices === null) {
    console.log(`${c.yellow}${t(lang, 'commit_cancelled')}${c.reset}`);
    process.exit(0);
  }

  if (!applyFileSelection(changedFiles, selectedIndices)) {
    console.log(`${c.red}${t(lang, 'select_failed')}${c.reset}`);
    process.exit(1);
  }

  if (selectedIndices.length === 0) {
    console.log(`${c.yellow}${t(lang, 'select_no_files_selected')}${c.reset}`);
    return false;
  }

  console.log(`${c.cyan}${t(lang, 'staging_selected', String(selectedIndices.length))}${c.reset}`);
  return true;
}

function notifyCommitSuccess(lang: Language, successMsgKey: 'commit_success' | 'edit_success' | 'custom_success') {
  console.log(`${c.green}${t(lang, successMsgKey)}${c.reset}`);
  const remainingDiff = getStagedDiff();
  if (remainingDiff) {
    console.log(`${c.cyan}${t(lang, 'staged_files_preserved')}${c.reset}`);
  }
}

async function configureSettings(scope: 'global' | 'local', currentLang: Language) {
  const isLocal = scope === 'local';
  const targetFile = isLocal ? LOCAL_CONFIG_FILE : GLOBAL_CONFIG_FILE;

  console.log(`${c.blue}============================================================${c.reset}`);
  console.log(`${c.bold}${t(currentLang, isLocal ? 'config_local_title' : 'config_global_title')}${c.reset}`);
  console.log(`${c.blue}============================================================${c.reset}\n`);

  const currentConfig = loadConfig();
  console.log(`${c.cyan}${t(currentLang, 'config_current_settings')}${c.reset}`);
  console.log(t(currentLang, 'config_current_lang', currentConfig.language));
  console.log(t(currentLang, 'config_current_provider', currentConfig.provider));
  console.log(t(currentLang, 'config_current_model', currentConfig.model));
  console.log(t(currentLang, 'config_current_review_level', currentConfig.reviewLevel || 'standard'));
  console.log(t(currentLang, 'config_current_message_style', currentConfig.messageStyle || DEFAULT_MESSAGE_STYLE));
  console.log('');

  // 1. 언어 선택
  console.log(`${c.cyan}${t(currentLang, 'config_lang_title')}${c.reset}`);
  const langChoice = await interactiveMenu(
    t(currentLang, 'config_lang_title'),
    ['한국어 (Korean)', 'English', t(currentLang, 'config_skip')],
    0
  );
  let newLang: Language = currentConfig.language;
  if (langChoice === 0) newLang = 'ko';
  else if (langChoice === 1) newLang = 'en';

  // 2. AI CLI 선택
  console.log(`\n${c.cyan}${t(newLang, 'config_provider_title')}${c.reset}`);
  const provChoice = await interactiveMenu(
    t(newLang, 'config_provider_title'),
    ['agy (Antigravity / Gemini)', 'claude (Claude Code)', t(newLang, 'config_skip')],
    currentConfig.provider === 'claude' ? 1 : 0
  );
  let newProvider: Provider = currentConfig.provider || 'agy';
  if (provChoice === 0) newProvider = 'agy';
  else if (provChoice === 1) newProvider = 'claude';

  if (!isCommandAvailable(newProvider)) {
    console.log(`${c.yellow}${t(newLang, 'provider_not_installed', newProvider)}${c.reset}`);
  }

  // 3. 모델 선택
  console.log(`\n${c.cyan}${t(newLang, 'config_model_title')}${c.reset}`);
  console.log(t(newLang, 'config_model_fetching'));

  const models = await fetchAvailableModels(newProvider);
  let newModel: string | undefined = currentConfig.model;

  if (models.length === 0) {
    console.log(`${c.yellow}${t(newLang, 'config_model_fetch_failed')}${c.reset}`);
    const manual = await promptInput(t(newLang, 'config_model_manual_prompt'));
    if (manual.toLowerCase() === 'clear') {
      newModel = undefined;
    } else if (manual) {
      newModel = manual;
    }
  } else {
    const modelOpts = [
      t(newLang, 'config_skip'),
      t(newLang, 'config_clear'),
      ...models.map((m) => m.displayName),
    ];
    const modelIdx = await interactiveMenu(t(newLang, 'config_model_title'), modelOpts, 0);

    if (modelIdx === 0) {
      // keep
    } else if (modelIdx === 1) {
      newModel = undefined;
    } else {
      newModel = models[modelIdx - 2].id;
    }
  }

  // 4. 기본 리뷰 레벨 선택
  console.log(`\n${c.cyan}${t(newLang, 'config_review_level_title')}${c.reset}`);
  const reviewLevels: ReviewLevel[] = ['light', 'standard', 'strict'];
  const reviewOpts = [
    t(newLang, 'config_skip'),
    'light (Fast / Basic secrets & debug check)',
    'standard (Normal / Logic & error handling check)',
    'strict (Deep / Code quality & best practices)',
  ];
  const curLvl = currentConfig.reviewLevel || 'standard';
  const curLevelIdx = curLvl === 'light' ? 1 : curLvl === 'strict' ? 3 : 2;
  const reviewChoice = await interactiveMenu(t(newLang, 'config_review_level_title'), reviewOpts, curLevelIdx);
  let newReviewLevel: ReviewLevel = curLvl;
  if (reviewChoice >= 1 && reviewChoice <= 3) {
    newReviewLevel = reviewLevels[reviewChoice - 1];
  }

  // 5. 커밋 메시지 스타일 선택
  console.log(`\n${c.cyan}${t(newLang, 'config_message_style_title')}${c.reset}`);
  const curStyle = currentConfig.messageStyle || DEFAULT_MESSAGE_STYLE;
  const styleOpts = [
    t(newLang, 'config_skip'),
    ...MESSAGE_STYLES.map((style) => t(newLang, `message_style_${style}`)),
  ];
  const styleChoice = await interactiveMenu(
    t(newLang, 'config_message_style_title'),
    styleOpts,
    MESSAGE_STYLES.indexOf(curStyle) + 1
  );
  const newMessageStyle: MessageStyle = styleChoice >= 1 ? MESSAGE_STYLES[styleChoice - 1] : curStyle;

  saveConfig(scope, {
    language: newLang,
    provider: newProvider,
    model: newModel,
    reviewLevel: newReviewLevel,
    messageStyle: newMessageStyle,
  });

  console.log(`\n${c.green}${t(newLang, 'config_saved', targetFile)}${c.reset}`);
}

/**
 * GitHub 최신 릴리스를 확인하고 첨부된 패키지로 업데이트
 */
async function runUpdate(lang: Language, yes: boolean): Promise<number> {
  const current = getCurrentVersion();
  console.log(`${c.cyan}${t(lang, 'update_checking', current)}${c.reset}`);

  const latest = await fetchLatestRelease();
  if (latest === null) {
    console.log(`${c.red}${t(lang, 'update_fetch_failed', RELEASES_PAGE)}${c.reset}`);
    return 1;
  }
  if (latest === 'none') {
    console.log(`${c.yellow}${t(lang, 'update_no_release', RELEASES_PAGE)}${c.reset}`);
    return 0;
  }
  if (compareVersions(latest.version, current) <= 0) {
    console.log(`${c.green}${t(lang, 'update_latest', current)}${c.reset}`);
    markUpdated(latest.version);
    return 0;
  }

  console.log(`${c.green}${t(lang, 'update_available', latest.version, current)}${c.reset}\n`);
  if (latest.notes) {
    const noteLines = latest.notes.split(/\r?\n/);
    console.log(noteLines.slice(0, 20).join('\n'));
    if (noteLines.length > 20) console.log(`... (${latest.htmlUrl})`);
    console.log('');
  }

  if (!latest.packageUrl) {
    console.log(`${c.red}${t(lang, 'update_no_asset', latest.htmlUrl)}${c.reset}`);
    return 1;
  }

  if (!yes) {
    const choice = await interactiveMenu(
      t(lang, 'update_confirm', latest.version),
      [t(lang, 'action_yes'), t(lang, 'action_no')],
      0
    );
    if (choice !== 0) {
      console.log(`${c.yellow}${t(lang, 'editor_cancelled')}${c.reset}`);
      return 0;
    }
  }

  console.log(`${c.cyan}${t(lang, 'update_installing', latest.tagName)}${c.reset}`);
  const result = installReleasePackage(latest.packageUrl);
  if (result.ok) {
    markUpdated(latest.version);
    console.log(`${c.green}${t(lang, 'update_success', latest.version)}${c.reset}`);
    return 0;
  }

  console.log(`${c.red}${t(lang, 'update_failed')}${c.reset}`);
  const manual = `npm install -g ${latest.packageUrl}`;
  const hint = result.permissionDenied && process.platform !== 'win32' ? `sudo ${manual}` : manual;
  console.log(`${c.cyan}${t(lang, 'update_manual', hint)}${c.reset}`);
  return 1;
}

async function main() {
  const args = expandShortFlags(process.argv.slice(2));

  // 플래그 파싱
  let stageAllFlag = false;
  let selectFilesFlag = false;
  let reviewFlag = false;
  let reviewLevelOverride: ReviewLevel | undefined;
  let providerOverride: Provider | undefined;
  let printFlag = false;
  let yesFlag = false;
  let amendFlag = false;
  let action: string | null = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--all' || arg === '-a') {
      stageAllFlag = true;
    } else if (arg === '--select' || arg === '-s') {
      selectFilesFlag = true;
    } else if (arg === '--review' || arg === '-r') {
      reviewFlag = true;
      const next = args[i + 1];
      if (next === 'light' || next === 'standard' || next === 'strict') {
        reviewLevelOverride = next;
        i++;
      }
    } else if (arg.startsWith('--review=')) {
      reviewFlag = true;
      const val = arg.split('=')[1];
      if (val === 'light' || val === 'standard' || val === 'strict') {
        reviewLevelOverride = val;
      }
    } else if (arg === '--review-level') {
      reviewFlag = true;
      const val = args[++i];
      if (val === 'light' || val === 'standard' || val === 'strict') {
        reviewLevelOverride = val;
      }
    } else if (arg.startsWith('--review-level=')) {
      reviewFlag = true;
      const val = arg.split('=')[1];
      if (val === 'light' || val === 'standard' || val === 'strict') {
        reviewLevelOverride = val;
      }
    } else if (arg === '--print' || arg === '--dry-run' || arg === '-p') {
      printFlag = true;
    } else if (arg === '--yes' || arg === '-y') {
      yesFlag = true;
    } else if (arg === '--amend') {
      amendFlag = true;
    } else if (arg === '--agy') {
      providerOverride = 'agy';
    } else if (arg === '--claude') {
      providerOverride = 'claude';
    } else if (arg === '--provider') {
      const val = args[++i];
      if (val === 'agy' || val === 'claude') {
        providerOverride = val;
      }
    } else if (arg.startsWith('--provider=')) {
      const val = arg.split('=')[1];
      if (val === 'agy' || val === 'claude') {
        providerOverride = val;
      }
    } else if (
      arg === '--setup' ||
      arg === '--unsetup' ||
      arg === '--configure' ||
      arg === '--config-global' ||
      arg === '--config-local' ||
      arg === '--update' ||
      arg === '--version' ||
      arg === '-v' ||
      arg === '--install-hook' ||
      arg === '--uninstall-hook' ||
      arg === '--help' ||
      arg === '-h'
    ) {
      action = arg;
    } else {
      console.log(`${c.red}❌ Unknown option: ${arg}${c.reset}`);
      console.log('Usage: aic [--all|-a] [--select|-s] [--review|-r [light|standard|strict]] [--print|-p] [--yes|-y] [--amend] [--provider <agy|claude>] [--configure] [--setup|--unsetup] [--install-hook|--uninstall-hook] [--update] [--version|-v] [--help|-h]');
      process.exit(1);
    }
  }

  // --print: 생성된 메시지만 stdout으로 출력 (진행 상황/안내는 stderr로 보내 파이프·훅에서 사용 가능)
  const writeResult = process.stdout.write.bind(process.stdout);
  if (printFlag) {
    process.stdout.write = process.stderr.write.bind(process.stderr) as typeof process.stdout.write;
  }
  // 사용자 입력 없이 끝까지 진행하는 모드
  const nonInteractive = printFlag || yesFlag;

  // 설정 확인 (없으면 최초 실행 — 비대화형 모드에서는 기본값 사용)
  let config = loadConfig(providerOverride);
  if (!fs.existsSync(GLOBAL_CONFIG_FILE) && !nonInteractive) {
    config = await runFirstTimeSetup();
  }

  const lang = config.language;

  // 명령어 분기
  if (action === '--help' || action === '-h') {
    console.log(`${c.bold}${t(lang, 'welcome')}${c.reset}\n`);
    console.log(`${c.cyan}${t(lang, 'help_usage')}${c.reset}\n`);
    console.log(`${c.cyan}${t(lang, 'help_options')}${c.reset}`);
    process.exit(0);
  }

  if (action === '--setup') {
    console.log(`${c.cyan}${t(lang, 'setup_progress')}${c.reset}`);
    if (setupGitAlias()) {
      console.log(`${c.green}${t(lang, 'setup_success')}${c.reset}`);
      console.log(`${c.cyan}${t(lang, 'setup_available')}${c.reset}`);
    } else {
      console.log(`${c.red}${t(lang, 'setup_failed')}${c.reset}`);
      process.exit(1);
    }
    process.exit(0);
  }

  if (action === '--unsetup') {
    console.log(`${c.cyan}${t(lang, 'unsetup_progress')}${c.reset}`);
    if (unsetupGitAlias()) {
      console.log(`${c.green}${t(lang, 'unsetup_success')}${c.reset}`);
      console.log(`${c.cyan}${t(lang, 'unsetup_available')}${c.reset}\n`);
      console.log(`${c.cyan}${t(lang, 'unsetup_help')}${c.reset}`);
    } else {
      console.log(`${c.red}${t(lang, 'unsetup_failed')}${c.reset}`);
      process.exit(1);
    }
    process.exit(0);
  }

  if (action === '--version' || action === '-v') {
    console.log(getCurrentVersion());
    process.exit(0);
  }

  if (action === '--update') {
    process.exit(await runUpdate(lang, yesFlag));
  }

  if (action === '--install-hook' || action === '--uninstall-hook') {
    if (!isInsideGitRepo()) {
      console.log(`${c.red}${t(lang, 'not_git_repo')}${c.reset}`);
      process.exit(1);
    }
    const installing = action === '--install-hook';
    const res = installing ? installCommitMsgHook() : uninstallCommitMsgHook();
    const key = `${installing ? 'hook_install' : 'hook_uninstall'}_${res}`;
    console.log(`${res === 'ok' ? c.green : c.yellow}${t(lang, key)}${c.reset}`);
    process.exit(res === 'ok' ? 0 : 1);
  }

  if (action === '--config-global') {
    await configureSettings('global', lang);
    process.exit(0);
  }

  if (action === '--config-local') {
    await configureSettings('local', lang);
    process.exit(0);
  }

  if (action === '--configure') {
    const choice = await interactiveMenu(
      t(lang, 'config_which'),
      [t(lang, 'config_choice_global'), t(lang, 'config_choice_local')],
      0
    );
    await configureSettings(choice === 0 ? 'global' : 'local', lang);
    process.exit(0);
  }

  console.log(`${c.magenta}${t(lang, 'welcome')}${c.reset}`);

  // 새 버전 알림 (12시간에 한 번만 네트워크 확인, 최대 1.5초 대기, 실패 시 조용히 넘어감)
  // --print(훅/스크립트)·CI 환경·AIC_NO_UPDATE_CHECK·updateCheck: false 에서는 생략
  if (!printFlag && !process.env.CI && !process.env.AIC_NO_UPDATE_CHECK && config.updateCheck !== false) {
    const newer = await checkForNewerVersion();
    if (newer) {
      console.log(`${c.yellow}${t(lang, 'update_notice', newer, getCurrentVersion())}${c.reset}`);
    }
  }

  // Git 저장소 확인
  if (!isInsideGitRepo()) {
    console.log(`${c.red}${t(lang, 'not_git_repo')}${c.reset}`);
    process.exit(1);
  }

  // --select / --all 플래그 처리
  if (selectFilesFlag) {
    const selectedOk = await runInteractiveFileSelection(lang);
    if (!selectedOk) {
      process.exit(0);
    }
  } else if (stageAllFlag) {
    console.log(`${c.cyan}${t(lang, 'staging_all')}${c.reset}`);
    stageAll();
  }

  const provider = config.provider || 'agy';
  const model = config.model;
  const timeoutMs = config.timeoutSeconds ? config.timeoutSeconds * 1000 : undefined;
  const diffBudget = getDiffBudget(provider);
  const messageStyle = config.messageStyle ?? DEFAULT_MESSAGE_STYLE;

  // --amend: 직전 커밋의 변경분 + 현재 staged 변경분을 합쳐 메시지 생성
  let diffBase: string | undefined;
  if (amendFlag) {
    const base = getAmendDiffBase();
    if (!base) {
      console.log(`${c.red}${t(lang, 'amend_no_head')}${c.reset}`);
      process.exit(1);
    }
    diffBase = base;
  }
  const commitOptions = { amend: amendFlag };

  // AI CLI 설치 확인
  if (!isCommandAvailable(provider)) {
    console.log(`${c.yellow}${t(lang, 'provider_not_installed', provider)}${c.reset}\n`);
    if (nonInteractive) process.exit(1);
    const fallbackChoice = await interactiveMenu(
      t(lang, 'editor_prompt'),
      [t(lang, 'action_yes'), t(lang, 'action_no')],
      0
    );
    if (fallbackChoice === 0) {
      console.log(`${c.cyan}${t(lang, 'fallback_editor')}${c.reset}\n`);
      createIndexSnapshot();
      process.exit(commitInteractive(commitOptions));
    } else {
      console.log(`${c.cyan}${t(lang, 'editor_cancelled')}${c.reset}`);
      process.exit(0);
    }
  }

  // Staged 변경사항 확인
  let stagedDiff = getStagedDiff(diffBase);
  if (!stagedDiff) {
    const changedFiles = getChangedFiles();
    if (changedFiles.length === 0) {
      console.log(`${c.yellow}${t(lang, 'no_staged_files')}${c.reset}\n`);
      console.log(`${c.cyan}${t(lang, 'no_changes')}${c.reset}`);
      process.exit(1);
    }

    console.log(`${c.yellow}${t(lang, 'no_staged_files')}${c.reset}\n`);
    if (nonInteractive) {
      console.log(`${c.cyan}${t(lang, 'choose_action')}${c.reset}`);
      process.exit(1);
    }
    console.log(`${c.cyan}${t(lang, 'unstaged_files')}${c.reset}`);
    changedFiles.slice(0, 10).forEach((f) => console.log(`  ${formatChangedFileLabel(f)}`));
    if (changedFiles.length > 10) {
      console.log(`${c.yellow}... +${changedFiles.length - 10} more${c.reset}`);
    }
    console.log('');

    const choice = await interactiveMenu(
      t(lang, 'no_staged_action_prompt'),
      [
        t(lang, 'no_staged_action_select'),
        t(lang, 'no_staged_action_all'),
        t(lang, 'action_no'),
      ],
      0
    );

    if (choice === 0) {
      const selectedOk = await runInteractiveFileSelection(lang);
      if (!selectedOk) {
        process.exit(0);
      }
    } else if (choice === 1) {
      console.log(`${c.cyan}${t(lang, 'staging_all')}${c.reset}`);
      stageAll();
    } else {
      console.log(`${c.yellow}${t(lang, 'commit_cancelled')}${c.reset}`);
      process.exit(0);
    }

    stagedDiff = getStagedDiff();
    if (!stagedDiff) {
      console.log(`${c.yellow}${t(lang, 'no_staged_files')}${c.reset}`);
      process.exit(1);
    }
  }

  // 커밋 생성 도중 새로 staging된 파일이 포함되지 않도록 인덱스 스냅샷 생성 (--print는 커밋하지 않으므로 생략)
  if (!printFlag) {
    createIndexSnapshot();
  }

  console.log(`${c.cyan}${t(lang, 'analyzing_staged')}${c.reset}`);

  // 브랜치 이슈 키 감지
  const issueKey = detectIssueKey();
  if (issueKey) {
    console.log(`${c.cyan}${t(lang, 'detected_issue', issueKey)}${c.reset}`);
  }

  const stagedStatus = getStagedNameStatus(diffBase);
  const stagedStat = getStagedStat(diffBase);
  // amend 시에는 고쳐 쓸 대상인 HEAD 커밋 제목은 참고에서 제외
  const recentCommits = getRecentCommitSubjects(config.recentCommits ?? 10, amendFlag ? 1 : 0);

  const reviewLevel: ReviewLevel = reviewLevelOverride || config.reviewLevel || 'standard';
  let reviewSummaryForCommit: string | null = null;

  /**
   * 커밋 메시지 생성 (상세 프롬프트 → 실패 시 단순 프롬프트 → 한자 포함 시 재작성)
   */
  const generateMessage = async (
    reviewSummary: string | null,
    refinement: { previousMessage: string; feedback: string } | null = null
  ): Promise<{ result: AiExecutionResult; aiMessage: string }> => {
    const detailedPrompt = createDetailedPrompt({
      language: lang,
      stagedStatus,
      stagedStat,
      diff: stagedDiff,
      issueKey,
      reviewSummary,
      diffBudget,
      recentCommits,
      refinement,
      messageStyle,
    });

    let result = await executeAiCli({ provider, prompt: detailedPrompt, model, timeoutMs });
    let aiMessage = result.output;

    // 만약 메시지가 너무 짧거나 실패한 경우 단순 프롬프트 재시도 (타임아웃/피드백 재생성이면 재시도하지 않음)
    // 한 줄 스타일은 원래 짧으므로 기준을 낮춤
    const minLength = messageStyle === 'oneline' ? 10 : 30;
    if (!result.timedOut && !refinement && (!result.success || aiMessage.length < minLength)) {
      const simplePrompt = createSimplePrompt(lang, stagedStatus);
      result = await executeAiCli({ provider, prompt: simplePrompt, model, timeoutMs });
      aiMessage = result.output;
    }

    // 한국어 모드에서 한자(Hanja)가 섞인 경우 순수 한글로 1회 자동 재작성 요청
    if (result.success && aiMessage && lang === 'ko' && containsHanja(aiMessage)) {
      const retryResult = await executeAiCli({
        provider,
        prompt: createNoHanjaRetryPrompt(aiMessage),
        model,
        timeoutMs,
      });
      if (retryResult.success && retryResult.output) {
        aiMessage = retryResult.output;
      }
    }

    return { result, aiMessage };
  };

  // 리뷰와 동시에 시작한 메시지 생성 작업 (리뷰 요약은 formatCommitMessage가 본문 끝에 덧붙임)
  let pendingGeneration: Promise<{ result: AiExecutionResult; aiMessage: string }> | null = null;

  // --review 옵션: 사전 점검 (단일 / 조건부 병렬 분석)
  if (reviewFlag) {
    // 리뷰 대기 시간 동안 커밋 메시지를 미리 생성
    pendingGeneration = generateMessage(null);

    const stagedFiles = getStagedFilesDiffList(stagedDiff);
    const concurrency = Math.max(1, Math.floor(config.reviewConcurrency || 3));
    // 작은 변경은 프로세스 1개로 처리하는 편이 빠름 (CLI 기동 비용이 수 초)
    const isParallel = concurrency > 1 && stagedFiles.length > 1 && stagedDiff.length > PARALLEL_REVIEW_THRESHOLD;
    // 묶음 수가 동시 실행 수에 가깝도록 파일을 병합하여 프로세스 실행 횟수 최소화
    const batchChars = Math.min(diffBudget, Math.max(MIN_REVIEW_BATCH_CHARS, Math.ceil(stagedDiff.length / concurrency)));
    const reviewBatches = isParallel ? groupFileDiffs(stagedFiles, batchChars) : [];

    let reviewResult: ReviewResult;

    if (reviewBatches.length > 1) {
      const spinner = new Spinner(t(lang, 'review_analyzing_parallel', String(stagedFiles.length), reviewLevel));
      spinner.start();

      const aiResults = await executeParallelAiCli(
        reviewBatches,
        async (fileDiff) => {
          const prompt = createReviewPrompt({
            language: lang,
            level: reviewLevel,
            diff: fileDiff.diff,
            fileName: fileDiff.file,
            diffBudget,
          });
          return executeAiCli({ provider, prompt, model, timeoutMs });
        },
        concurrency
      );

      spinner.stop(aiResults.some((r) => r.success));

      const parsedResults = aiResults.map((r) => parseReviewOutput(r.output, reviewLevel));
      reviewResult = mergeReviewResults(parsedResults, reviewLevel);
    } else {
      const spinner = new Spinner(t(lang, 'review_analyzing_single', reviewLevel));
      spinner.start();

      const reviewPrompt = createReviewPrompt({
        language: lang,
        level: reviewLevel,
        diff: stagedDiff,
        diffBudget,
      });

      const singleResult = await executeAiCli({
        provider,
        prompt: reviewPrompt,
        model,
        timeoutMs,
      });

      spinner.stop(singleResult.success);
      reviewResult = parseReviewOutput(singleResult.output, reviewLevel);
    }

    // 터미널에 점검 리포트 출력
    console.log(`\n${c.blue}============================================================${c.reset}`);
    console.log(`${c.bold}${t(lang, 'review_report_title', reviewLevel)}${c.reset}`);
    console.log(`${c.blue}============================================================${c.reset}\n`);
    console.log(reviewResult.rawReport);
    console.log(`\n${c.blue}============================================================${c.reset}\n`);

    // 점검 후 계속 진행할지 여부 확인
    const proceedOpts = [
      t(lang, 'review_proceed_yes'),
      t(lang, 'review_proceed_cancel'),
    ];
    // 치명적 문제가 발견되면 기본 선택을 '수정하러 가기'로 두어 실수로 커밋되는 것을 방지
    if (reviewResult.hasCritical) {
      console.log(`${c.red}${t(lang, 'review_critical_found')}${c.reset}\n`);
    }
    // 비대화형 모드: Critical이 있으면 중단, 없으면 그대로 진행
    const proceedChoice = nonInteractive
      ? reviewResult.hasCritical
        ? 1
        : 0
      : await interactiveMenu(t(lang, 'review_proceed_prompt'), proceedOpts, reviewResult.hasCritical ? 1 : 0);

    if (proceedChoice !== 0) {
      killActiveAiProcesses();
      cleanupIndexSnapshot();
      console.log(`${c.yellow}${t(lang, 'review_cancelled')}${c.reset}`);
      process.exit(nonInteractive ? 1 : 0);
    }

    reviewSummaryForCommit = reviewResult.commitSummary;
    console.log('');
  }

  // 커밋 메시지 생성 및 대화형 메뉴 루프
  let refinement: { previousMessage: string; feedback: string } | null = null;
  while (true) {
    const modelLabel = model ? `${provider} / ${model}` : provider;
    const spinner = new Spinner(t(lang, 'ai_generating', modelLabel));
    spinner.start();

    let generation: { result: AiExecutionResult; aiMessage: string };
    if (pendingGeneration) {
      generation = await pendingGeneration;
      pendingGeneration = null;
    } else {
      generation = await generateMessage(reviewSummaryForCommit, refinement);
    }
    refinement = null;
    const { result, aiMessage } = generation;

    spinner.stop(result.success && Boolean(aiMessage));

    if (!result.success || !aiMessage) {
      console.log(`\n${c.yellow}${t(lang, result.timedOut ? 'ai_timeout' : 'ai_no_response')}${c.reset}`);
      if (nonInteractive) {
        cleanupIndexSnapshot();
        process.exit(1);
      }
      console.log(`${c.cyan}${t(lang, 'fallback_editor')}${c.reset}\n`);
      process.exit(commitInteractive(commitOptions));
    }

    // 포맷팅 정제
    const formattedMessage = formatCommitMessage(aiMessage, issueKey, reviewSummaryForCommit, messageStyle);

    if (printFlag) {
      writeResult(`${formattedMessage}\n`);
      process.exit(0);
    }

    console.log(`\n${c.blue}============================================================${c.reset}`);
    console.log(`${c.green}${t(lang, 'ai_generated')}${c.reset}`);
    console.log(`${c.bold}"${formattedMessage}"${c.reset}`);
    console.log(`${c.blue}============================================================${c.reset}\n`);

    // 제목 길이 검증
    const titleMax = config.titleMaxLength || DEFAULT_TITLE_MAX_LENGTH;
    const titleCheck = checkTitleLength(formattedMessage, titleMax);
    if (titleCheck.tooLong) {
      console.log(`${c.yellow}${t(lang, 'title_too_long', String(titleCheck.length), String(titleMax))}${c.reset}\n`);
    }

    // 변경사항 통계 출력 (이미 조회한 name-status 재사용)
    const stats = getChangeStats(stagedStatus);
    console.log(`${c.cyan}${t(lang, 'change_summary')}${c.reset}`);
    if (stats.added > 0) console.log(`${c.green}${t(lang, 'new_files', String(stats.added))}${c.reset}`);
    if (stats.modified > 0) console.log(`${c.yellow}${t(lang, 'modified_files', String(stats.modified))}${c.reset}`);
    if (stats.deleted > 0) console.log(`${c.red}${t(lang, 'deleted_files', String(stats.deleted))}${c.reset}`);
    console.log('');

    const commitActions = ['yes', 'regenerate', 'regenerate_hint', 'edit', 'custom', 'cancel'] as const;
    const commitOpts = [
      t(lang, 'action_yes'),
      t(lang, 'action_regenerate'),
      t(lang, 'action_regenerate_hint'),
      t(lang, 'action_edit'),
      t(lang, 'action_custom'),
      t(lang, 'action_no'),
    ];

    const action = yesFlag
      ? 'yes'
      : (commitActions[await interactiveMenu(t(lang, 'commit_prompt'), commitOpts, 0)] ?? 'cancel');

    if (action === 'yes') {
      const ok = commitWithMessage(formattedMessage, commitOptions);
      if (ok) {
        notifyCommitSuccess(lang, 'commit_success');
        process.exit(0);
      } else {
        cleanupIndexSnapshot();
        console.log(`${c.red}${t(lang, 'commit_failed')}${c.reset}`);
        process.exit(1);
      }
    }

    if (action === 'regenerate') {
      console.log(`\n${c.cyan}${t(lang, 'regenerating_message')}${c.reset}\n`);
      continue;
    }

    // 지시사항(예: "더 짧게", "fix로")을 받아 이전 결과를 고쳐 다시 생성
    if (action === 'regenerate_hint') {
      const feedback = await promptInput(`${c.cyan}${t(lang, 'regenerate_hint_prompt')}${c.reset} `);
      if (feedback) {
        refinement = { previousMessage: formattedMessage, feedback };
      }
      console.log(`\n${c.cyan}${t(lang, 'regenerating_message')}${c.reset}\n`);
      continue;
    }

    if (action === 'edit') {
      const tmpFile = path.join(os.tmpdir(), `aic_edit_${process.pid}.txt`);
      fs.writeFileSync(tmpFile, formattedMessage, 'utf8');

      console.log(`${c.cyan}${t(lang, 'editor_starting')}${c.reset}`);
      const editor = process.env.EDITOR || (process.platform === 'win32' ? 'notepad' : 'vi');
      spawnSync(editor, [tmpFile], {
        stdio: 'inherit',
        env: { ...process.env, LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8' },
      });

      let exitCode = 0;
      if (fs.existsSync(tmpFile)) {
        let editedContent = fs.readFileSync(tmpFile, 'utf8').trim();
        // 에디터에서 UTF-8 BOM을 붙여 저장했을 경우 BOM 제거
        editedContent = editedContent.replace(/^\uFEFF/, '').trim();
        if (editedContent.length > 0) {
          fs.writeFileSync(tmpFile, editedContent, 'utf8');
          if (commitWithFile(tmpFile, commitOptions)) {
            notifyCommitSuccess(lang, 'edit_success');
          } else {
            cleanupIndexSnapshot();
            console.log(`${c.red}${t(lang, 'commit_failed')}${c.reset}`);
            exitCode = 1;
          }
        } else {
          cleanupIndexSnapshot();
          console.log(`${c.yellow}${t(lang, 'edit_cancelled')}${c.reset}`);
        }
        try {
          fs.unlinkSync(tmpFile);
        } catch {
          // 무시
        }
      } else {
        cleanupIndexSnapshot();
      }
      process.exit(exitCode);
    }

    if (action === 'custom') {
      const custom = await promptInput(`${c.cyan}${t(lang, 'custom_message')}${c.reset} `);
      if (custom.length > 0) {
        if (commitWithMessage(custom, commitOptions)) {
          notifyCommitSuccess(lang, 'custom_success');
          process.exit(0);
        } else {
          cleanupIndexSnapshot();
          console.log(`${c.red}${t(lang, 'commit_failed')}${c.reset}`);
          process.exit(1);
        }
      } else {
        cleanupIndexSnapshot();
        console.log(`${c.yellow}${t(lang, 'empty_message')}${c.reset}`);
        console.log(`${c.red}${t(lang, 'commit_failed')}${c.reset}`);
        process.exit(1);
      }
    }

    if (action === 'cancel') {
      cleanupIndexSnapshot();
      console.log(`${c.yellow}${t(lang, 'commit_cancelled')}${c.reset}`);
      process.exit(0);
    }
  }
  process.exit(0);
}

main().catch((err) => {
  cleanupIndexSnapshot();
  console.error(`${c.red}Fatal Error: ${err.message}${c.reset}`);
  process.exit(1);
});
