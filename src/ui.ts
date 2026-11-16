import readline from 'readline';

export const c = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
  white: '\x1b[37m',
};

// 터미널 커서 복원 보장
export function showCursor(): void {
  process.stdout.write('\x1b[?25h');
}

export function hideCursor(): void {
  process.stdout.write('\x1b[?25l');
}

// 프로세스 종료 시 커서 복구 핸들러 등록
process.on('exit', () => showCursor());
process.on('SIGINT', () => {
  showCursor();
  process.exit(130);
});
process.on('SIGTERM', () => {
  showCursor();
  process.exit(143);
});

/**
 * 단일 문자의 터미널 표시 너비 계산 (한글/전각/이모지 등은 2칸, 조합문자/변형선택자는 0칸)
 */
export function getCharWidth(char: string): number {
  const code = char.codePointAt(0);
  if (!code) return 0;
  // 제어 문자
  if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return 0;

  // 0칸: 결합 분음 부호, 제로 너비 문자, 이모지 변형 선택자 (Variation Selector)
  if (
    (code >= 0x0300 && code <= 0x036f) || // Combining Diacritical Marks
    (code >= 0xfe00 && code <= 0xfe0f) || // Variation Selectors
    (code >= 0xe0100 && code <= 0xe01ef) || // Variation Selectors Supplement
    code === 0x200b || // Zero Width Space
    code === 0x200c || // Zero Width Non-Joiner
    code === 0x200d || // Zero Width Joiner
    code === 0xfeff // Zero Width No-Break Space (BOM)
  ) {
    return 0;
  }

  // 2칸: 한글, CJK, 전각 문자, 기호 및 이모지
  if (
    (code >= 0x1100 && code <= 0x11ff) || // 한글 자모
    (code >= 0x3130 && code <= 0x318f) || // 한글 호환 자모 (ㄱ, ㄴ, ㅏ 등)
    (code >= 0xa960 && code <= 0xa97f) || // 한글 자모 확장-A
    (code >= 0xac00 && code <= 0xd7a3) || // 한글 음절 (가~힣)
    (code >= 0xd7b0 && code <= 0xd7ff) || // 한글 자모 확장-B
    (code >= 0x2e80 && code <= 0xa4cf) || // CJK 부수 및 한자
    (code >= 0xf900 && code <= 0xfaff) || // CJK 호환 한자
    (code >= 0xfe10 && code <= 0xfe19) || // 세로 형태
    (code >= 0xfe30 && code <= 0xfe6f) || // CJK 호환 형태
    (code >= 0xff01 && code <= 0xff60) || // 전각 문자
    (code >= 0xffe0 && code <= 0xffe6) || // 전각 기호
    (code >= 0x2600 && code <= 0x27bf) || // 기타 기호 및 딩뱃 (⚠️, ✅, ❌, ✏️ 등)
    (code >= 0x2b50 && code <= 0x2b55) || // 별, 동그라미 등
    (code >= 0x1f000 && code <= 0x1faff) || // 각종 이모지 및 픽토그램 (🤖, 📦, 💡, 🔄 등)
    (code >= 0x20000 && code <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

/**
 * 터미널 너비에 맞게 문자열 자르기 (자동 줄바꿈 및 글자 깨짐 방지)
 */
export function truncateToWidth(str: string, maxWidth: number, ellipsis = '...'): string {
  const clean = str.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
  let currentWidth = 0;
  for (const char of clean) {
    currentWidth += getCharWidth(char);
  }
  if (currentWidth <= maxWidth) return str;

  const ellipsisWidth = ellipsis.length;
  if (maxWidth <= ellipsisWidth) {
    return ellipsis.slice(0, Math.max(0, maxWidth));
  }

  let truncated = '';
  let width = 0;
  for (const char of clean) {
    const w = getCharWidth(char);
    if (width + w + ellipsisWidth > maxWidth) break;
    truncated += char;
    width += w;
  }
  return truncated + ellipsis;
}

// 브라일 스피너
export class Spinner {
  private timer: NodeJS.Timeout | null = null;
  private readonly frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
  private frameIdx = 0;
  private message: string;

  constructor(message: string) {
    this.message = message;
  }

  private formatLine(symbolOrFrame: string): string {
    const cols = process.stdout.columns && process.stdout.columns > 0 ? process.stdout.columns : 80;
    // 심볼(1~2칸) + 공백(1칸) + 터미널 자동줄바꿈 여유버퍼(2칸) 감안
    const maxMsgWidth = Math.max(10, cols - 4);
    const displayMessage = truncateToWidth(this.message, maxMsgWidth);
    return `${displayMessage} ${symbolOrFrame}`;
  }

  start(): void {
    hideCursor();
    this.frameIdx = 0;
    this.timer = setInterval(() => {
      const frame = this.frames[this.frameIdx % this.frames.length];
      this.frameIdx++;
      // \r\x1b[2K: 커서를 맨 앞으로 이동하고 현재 행 전체를 지움
      process.stdout.write(`\r\x1b[2K${c.cyan}${this.formatLine(frame)}${c.reset}`);
    }, 80);
  }

  stop(success = true): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    const symbol = success ? `${c.green}✓${c.reset}` : `${c.red}✗${c.reset}`;
    process.stdout.write(`\r\x1b[2K${c.cyan}${this.formatLine(symbol)}${c.reset}\n`);
    showCursor();
  }
}

/**
 * 대화형 TUI 선택 메뉴 (방향키 및 숫자 입력 지원)
 */
export async function interactiveMenu(
  prompt: string,
  options: string[],
  defaultIndex = 0
): Promise<number> {
  let selected = Math.max(0, Math.min(defaultIndex, options.length - 1));
  let inputBuffer = '';
  let renderedLines = 0;

  function render(isUpdate = false) {
    if (isUpdate && renderedLines > 0) {
      // 이전 렌더링된 줄 지우기
      readline.cursorTo(process.stdout, 0);
      readline.moveCursor(process.stdout, 0, -renderedLines);
      readline.clearScreenDown(process.stdout);
    }

    const output: string[] = [];
    output.push(`${c.cyan}${prompt}${c.reset}`);
    if (inputBuffer) {
      output.push(`  ${c.yellow}입력중: ${inputBuffer}${c.reset}`);
    }

    options.forEach((opt, idx) => {
      const num = idx + 1;
      if (idx === selected) {
        output.push(`  ${c.green}▶ ${num}. ${opt}${c.reset}`);
      } else {
        output.push(`    ${num}. ${opt}`);
      }
    });

    renderedLines = output.length;
    process.stdout.write(output.join('\n') + '\n');
  }

  hideCursor();
  render(false);

  return new Promise<number>((resolve) => {
    const isRaw = process.stdin.isRaw;
    if (process.stdin.setRawMode) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();

    const onData = (data: Buffer) => {
      const key = data.toString();

      // Ctrl+C
      if (key === '\u0003') {
        cleanup();
        process.exit(130);
      }

      // Arrow Up (\u001b[A)
      if (key === '\u001b[A' || key === '\u001bOA') {
        selected = selected <= 0 ? options.length - 1 : selected - 1;
        inputBuffer = '';
        render(true);
        return;
      }

      // Arrow Down (\u001b[B)
      if (key === '\u001b[B' || key === '\u001bOB') {
        selected = selected >= options.length - 1 ? 0 : selected + 1;
        inputBuffer = '';
        render(true);
        return;
      }

      // Enter (\r or \n)
      if (key === '\r' || key === '\n') {
        cleanup();
        // 선택 완료 후 요약 출력
        if (renderedLines > 0) {
          readline.cursorTo(process.stdout, 0);
          readline.moveCursor(process.stdout, 0, -renderedLines);
          readline.clearScreenDown(process.stdout);
        }
        console.log(`${c.cyan}${prompt}${c.reset} ${c.green}${options[selected]}${c.reset}`);
        resolve(selected);
        return;
      }

      // Backspace (\x7f or \b)
      if (key === '\x7f' || key === '\b') {
        if (inputBuffer.length > 0) {
          inputBuffer = inputBuffer.slice(0, -1);
          render(true);
        }
        return;
      }

      // 숫자 입력
      if (/^[0-9]$/.test(key)) {
        inputBuffer += key;
        const num = parseInt(inputBuffer, 10);
        if (num >= 1 && num <= options.length) {
          selected = num - 1;
        }
        render(true);
        return;
      }
    };

    function cleanup() {
      process.stdin.removeListener('data', onData);
      if (process.stdin.setRawMode) {
        process.stdin.setRawMode(isRaw);
      }
      process.stdin.pause();
      showCursor();
    }

    process.stdin.on('data', onData);
  });
}

export interface MultiSelectOption {
  label: string;
  checked?: boolean;
}

/**
 * 대화형 TUI 다중 선택 메뉴 (체크박스, 스크롤, 전체선택 지원)
 */
export async function interactiveMultiSelect(
  prompt: string,
  options: MultiSelectOption[],
  helpText: string,
  selectedCountLabel: (selected: number, total: number) => string
): Promise<number[] | null> {
  if (options.length === 0) return [];

  let cursor = 0;
  let scrollOffset = 0;
  const checked = options.map((opt) => Boolean(opt.checked));
  let renderedLines = 0;

  function getMaxVisible(): number {
    const rows = process.stdout.rows && process.stdout.rows > 0 ? process.stdout.rows : 24;
    // 헤더(2줄) + 위/아래 더보기(최대 2줄) + 하단 요약(1줄) + 여유(2줄)
    return Math.max(5, Math.min(18, rows - 7));
  }

  function render(isUpdate = false) {
    if (isUpdate && renderedLines > 0) {
      readline.cursorTo(process.stdout, 0);
      readline.moveCursor(process.stdout, 0, -renderedLines);
      readline.clearScreenDown(process.stdout);
    }

    const cols = process.stdout.columns && process.stdout.columns > 0 ? process.stdout.columns : 80;
    const maxWidth = Math.max(20, cols - 2);
    const maxVisible = getMaxVisible();

    if (cursor < scrollOffset) {
      scrollOffset = cursor;
    } else if (cursor >= scrollOffset + maxVisible) {
      scrollOffset = cursor - maxVisible + 1;
    }

    const endIdx = Math.min(options.length, scrollOffset + maxVisible);
    const output: string[] = [];

    output.push(truncateToWidth(`${c.cyan}${prompt}${c.reset}`, maxWidth));
    output.push(truncateToWidth(`${c.dim}${helpText}${c.reset}`, maxWidth));

    if (scrollOffset > 0) {
      output.push(`  ${c.dim}↑ ... (${scrollOffset} more)${c.reset}`);
    }

    for (let idx = scrollOffset; idx < endIdx; idx++) {
      const isFocused = idx === cursor;
      const isChecked = checked[idx];
      const pointer = isFocused ? `${c.green}▶${c.reset}` : ' ';
      const box = isChecked ? `${c.green}[✓]${c.reset}` : `${c.dim}[ ]${c.reset}`;
      const rawLine = `  ${pointer} ${box} ${options[idx].label}`;
      output.push(truncateToWidth(rawLine, maxWidth));
    }

    const remainingBelow = options.length - endIdx;
    if (remainingBelow > 0) {
      output.push(`  ${c.dim}↓ ... (${remainingBelow} more)${c.reset}`);
    }

    const selectedCount = checked.filter(Boolean).length;
    output.push(`${c.cyan}${selectedCountLabel(selectedCount, options.length)}${c.reset}`);

    renderedLines = output.length;
    process.stdout.write(output.join('\n') + '\n');
  }

  hideCursor();
  render(false);

  return new Promise<number[] | null>((resolve) => {
    const isRaw = process.stdin.isRaw;
    if (process.stdin.setRawMode) {
      process.stdin.setRawMode(true);
    }
    process.stdin.resume();

    const onData = (data: Buffer) => {
      const key = data.toString();

      // Ctrl+C
      if (key === '\u0003') {
        cleanup();
        process.exit(130);
      }

      // Esc or q/Q -> Cancel
      if (key === '\u001b' || key === 'q' || key === 'Q') {
        cleanup();
        clearRendered();
        resolve(null);
        return;
      }

      // Arrow Up (\u001b[A) or k
      if (key === '\u001b[A' || key === '\u001bOA' || key === 'k') {
        cursor = cursor <= 0 ? options.length - 1 : cursor - 1;
        render(true);
        return;
      }

      // Arrow Down (\u001b[B) or j
      if (key === '\u001b[B' || key === '\u001bOB' || key === 'j') {
        cursor = cursor >= options.length - 1 ? 0 : cursor + 1;
        render(true);
        return;
      }

      // Space -> Toggle current item
      if (key === ' ') {
        checked[cursor] = !checked[cursor];
        render(true);
        return;
      }

      // a / A -> Toggle all
      if (key === 'a' || key === 'A') {
        const allChecked = checked.every(Boolean);
        for (let i = 0; i < checked.length; i++) {
          checked[i] = !allChecked;
        }
        render(true);
        return;
      }

      // Enter -> Confirm
      if (key === '\r' || key === '\n') {
        cleanup();
        clearRendered();
        const selectedIndices: number[] = [];
        checked.forEach((val, idx) => {
          if (val) selectedIndices.push(idx);
        });
        console.log(`${c.cyan}${prompt}${c.reset} ${c.green}${selectedCountLabel(selectedIndices.length, options.length)}${c.reset}`);
        resolve(selectedIndices);
        return;
      }
    };

    function clearRendered() {
      if (renderedLines > 0) {
        readline.cursorTo(process.stdout, 0);
        readline.moveCursor(process.stdout, 0, -renderedLines);
        readline.clearScreenDown(process.stdout);
      }
    }

    function cleanup() {
      process.stdin.removeListener('data', onData);
      if (process.stdin.setRawMode) {
        process.stdin.setRawMode(isRaw);
      }
      process.stdin.pause();
      showCursor();
    }

    process.stdin.on('data', onData);
  });
}

/**
 * 단일 줄 텍스트 입력 받기
 */
export async function promptInput(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}
