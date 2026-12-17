/**
 * 묶어 쓴 짧은 플래그를 분리 (예: -ar → -a -r, -sr strict → -s -r strict)
 */
export function expandShortFlags(argv: string[]): string[] {
  const out: string[] = [];
  for (const arg of argv) {
    if (/^-[a-zA-Z]{2,}$/.test(arg)) {
      for (const ch of arg.slice(1)) out.push(`-${ch}`);
    } else {
      out.push(arg);
    }
  }
  return out;
}
