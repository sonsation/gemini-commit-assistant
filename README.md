# 🤖 Gemini Commit Assistant

![screenshot](./screenshot.gif)

**English** | [한국어](README.ko.md)

AI-powered commit message generator supporting **Antigravity CLI (Gemini)** and **Claude Code CLI** with **Korean/English language support**.

- 🤖 **Multi-Provider**: Seamlessly switch between Antigravity (`agy`) and Claude Code (`claude`)
- 📝 **Rich Commit Messages**: Title, why/what summary, per-file bullet lists and `BREAKING CHANGE` footer
- ⬆️ **Easy Updates**: `aic --update` installs the latest GitHub release; you are notified on run when one is available
- 🔄 **Interactive Regenerate**: Retry anytime, or regenerate with instructions like "shorter" or "use fix:"
- 🧭 **Repository Style Learning**: Follows your existing conventions (scope, ticket format, tone) from recent commit titles
- 🪝 **Hook & Script Friendly**: `--print`, `--yes`, and a `prepare-commit-msg` hook for plain `git commit`
- 🎫 **Smart Issue Detection**: Extracts Jira/GitHub issue keys from git branches automatically
- 📝 **Conventional Commits**: Clean title and file-by-file detailed body format

## 📦 Installation

```bash
npm install -g gemini-commit-assistant
```

## 🚀 Usage

```bash
# Generate commit message for staged files
git add file1.js file2.js
aic # or ai-commit

# Review staged changes before commit
aic --review # or aic -r
aic -r strict # deep inspection with strict mode

# Stage all files and generate commit message
aic --all # ai-commit --all
aic -ar   # short flags can be combined (= -a -r)

# Print the message only (no commit, for scripts)
aic --print

# Commit without confirmation
aic --yes

# Regenerate the last commit message (includes staged changes)
aic --amend

# Pre-fill AI messages on plain `git commit`
aic --install-hook

# Update to the latest version / show version
aic --update
aic --version

# Configure language (Korean/English)
aic --configure # ai-commit --configure

# Set up git alias (optional)
aic --setup # ai-commit --setup
git aic  # git ai-commit
```

## 🔧 Options

| Option                | Description                                                          |
| --------------------- | -------------------------------------------------------------------- |
| `--all`, `-a`         | Stage all files before generating commit message                     |
| `--select`, `-s`      | Select changed files one by one and commit                           |
| `--review`, `-r`      | Review staged changes and include review in commit (`light` \| `standard` \| `strict`) |
| `--configure`         | Change language / AI CLI / model / review level / commit style       |
| `--provider`          | Use a specific AI CLI for this run (`agy` \| `claude`)               |
| `--print`, `-p`       | Print the generated message to stdout only (no commit; logs go to stderr) |
| `--yes`, `-y`         | Commit the generated message without asking (aborts on critical review) |
| `--amend`             | Regenerate the last commit message and `git commit --amend`          |
| `--setup`             | Set up git alias (`git aic`)                                         |
| `--unsetup`           | Remove git alias                                                     |
| `--install-hook`      | Install a `prepare-commit-msg` hook in the current repository        |
| `--update`            | Update to the latest GitHub release (`-y` skips confirmation)        |
| `--version`, `-v`     | Show the installed version                                           |
| `--uninstall-hook`    | Remove the hook installed by aic                                     |
| `--help`, `-h`        | Show help                                                            |

## 🔍 Pre-commit Inspection (Review) & Parallel Analysis

Use the `--review` (`-r`) option to inspect changes before committing:

```bash
aic -r            # Standard level inspection (default)
aic -r light      # Fast check (secrets, leftover console.log, fatal crash risks)
aic -r strict     # Deep review (best practices, robustness, performance, typing)
```

- **Review and Message in Parallel**: The commit message is generated while the review runs, so reviewing adds almost no wait.
- **Conditional Parallel Analysis**: Only large diffs are split into batched parallel reviews; small changes use a single AI call to avoid CLI startup overhead.
- **Critical Guard**: When critical issues are found, the default choice becomes "Cancel", and `--yes`/`--print` abort.
- **Embedded in Commit Log**: Review summaries (`[Review: <level>]`) are automatically appended to the commit body for future auditability.

## 🤖 Choosing an AI CLI (agy / claude)

You can pick which AI CLI generates your commit messages.

- **`agy`** — Antigravity CLI (Gemini) · default
- **`claude`** — Claude Code CLI

```bash
aic --configure         # interactively pick AI CLI + model (global/local)
aic --provider claude   # use claude for this run only
aic --claude            # shorthand for the above
aic --agy               # use agy for this run only
```

The choice is stored as `"provider"` in both the global config
(`~/.gemini-commit-config.json`) and the per-project `.aicrc`, with the
project config taking precedence.

## ⚙️ Advanced Settings

Add these keys directly to the global (`~/.gemini-commit-config.json`) or project (`.aicrc`) config file.

| Key                 | Default | Description                                                  |
| ------------------- | ------- | ------------------------------------------------------------ |
| `timeoutSeconds`    | `180`   | AI CLI response timeout (seconds); falls back to the editor  |
| `reviewConcurrency` | `3`     | Number of AI CLI processes for parallel review               |
| `recentCommits`     | `10`    | Recent commit titles used as style reference (`0` disables)  |
| `titleMaxLength`    | `72`    | Warn when the commit title exceeds this length               |
| `messageStyle`      | `"detailed"` | `"detailed"`, `"simple"` or `"oneline"` (also selectable in `aic --configure`) |
| `updateCheck`       | `true`  | Show a notice on run when a new version is available         |

```json
{
  "language": "en",
  "provider": "claude",
  "model": "haiku",
  "timeoutSeconds": 120,
  "recentCommits": 20
}
```

## 📝 Commit Message Format

Pick a style with `aic --configure` (global or per project), or set `messageStyle` in the config file.

| Style                  | Format                                                        |
| ---------------------- | ------------------------------------------------------------- |
| `detailed` *(default)* | Title + why summary + per-file bullet lists + `BREAKING CHANGE` |
| `simple`               | Title + one line per file                                     |
| `oneline`              | Title only                                                    |

The default (`detailed`) format looks like this. Files with a single item are shown on one line.

```
feat(auth): Switch to token-based authentication

Replace session auth with JWT because sessions were not invalidated on expiry.

src/auth.ts:
- Issue and verify JWT access tokens
- Refresh expired tokens with the refresh token

src/ui/Login.vue: Show login errors returned by the API

BREAKING CHANGE: /api/login response format changed
```

## ⬆️ Updating

```bash
aic --update      # check the latest release → show release notes → install
aic --update -y   # install without confirmation
```

- Installs the package (`.tgz`) attached to [GitHub Releases](https://github.com/sonsation/gemini-commit-assistant/releases) with `npm install -g`.
- `aic` tells you when a new version is available (checked at most every 12 hours). Disable with `updateCheck: false` or `AIC_NO_UPDATE_CHECK=1`.
- On permission errors, the command to run manually is shown.

## 🪝 Git Hook

```bash
aic --install-hook     # installs .git/hooks/prepare-commit-msg
git commit             # the editor opens with an AI message pre-filled
aic --uninstall-hook   # remove it
```

- Skipped for `-m`, `-F`, merge, squash and amend commits; never blocks a commit when the AI fails.
- Existing hooks created by other tools are never overwritten.

## 💰 Cost Benefits

**Gemini CLI Personal Account (Recommended):**

- **60 requests/minute + 1,000 requests/day** - FREE
- 10x higher limits than API key approach
- Sustainable for entire teams

**API Key Approach:**

- Only 100 requests/day - LIMITED

## 📋 Requirements

- Node.js 16.0.0+
- Git 2.0+
- At least one supported AI CLI installed and authenticated:
  - **Antigravity CLI (`agy`)** (default, Gemini)
  - **Claude Code CLI (`claude`)**

## 🛠️ Setup

Ensure your preferred AI CLI is installed and authenticated before running `aic`:

- **Antigravity (Gemini):** Ensure `agy` CLI is accessible in your `PATH`.
- **Claude Code:** Ensure `claude` CLI is accessible in your `PATH` (`npm install -g @anthropic-ai/claude-code`).

## 🎯 Examples

**Korean Mode:**

```bash
aic
# 🤖 AI 커밋 메시지 생성기 (Gemini 기반)
# "feat: 사용자 인증 시스템 구현"
```

**English Mode:**

```bash
aic
# 🤖 AI Commit CLI - AI-powered commit message generator
# "feat: Implement user authentication system"
```

## 📄 License

MIT License
