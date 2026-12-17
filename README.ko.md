# 🤖 Gemini Commit Assistant

![screenshot](./screenshot.gif)

[English](README.md) | **한국어**

**Antigravity CLI (Gemini)** 및 **Claude Code CLI**를 지원하며 **한국어/영어**로 커밋 메시지를 자동 생성하는 도구입니다.

- 🤖 **멀티 AI CLI 지원**: Antigravity (`agy`)와 Claude Code (`claude`) 중 자유롭게 선택
- 📝 **풍부한 커밋 메시지**: 제목 + 변경 이유 요약 + 파일별 상세 항목 + `BREAKING CHANGE` 표기
- ⬆️ **간편 업데이트**: `aic --update`로 GitHub 최신 릴리스 설치, 새 버전이 나오면 실행 시 알림
- 🔄 **대화형 재생성 (Regenerate)**: 생성된 메시지가 마음에 들지 않을 때 원클릭으로 다시 생성하거나, "더 짧게"·"fix로" 같은 지시사항을 붙여 재생성
- 🧭 **저장소 스타일 학습**: 최근 커밋 제목을 참고해 기존 컨벤션(scope, 티켓 표기, 어조)에 맞춰 작성
- 🪝 **git 훅 / 스크립트 연동**: `--print`, `--yes`, `prepare-commit-msg` 훅으로 일반 `git commit`에서도 사용
- 🎫 **브랜치 이슈 키 자동 감지**: 브랜치명에서 Jira/GitHub 이슈 번호(`PROJ-123`, `#45` 등)를 추출해 커밋 제목에 반영
- 📝 **Conventional Commits 규격**: 제목 + 파일별 상세 설명 형식 자동 포맷팅

## 📦 설치

```bash
npm install -g gemini-commit-assistant
```

## 🚀 사용법

```bash
# staged 파일로 커밋 메시지 생성
git add file1.js file2.js
aic # (또는 ai-commit)

# 변경사항 사전 점검(코드 리뷰) 후 커밋 생성
aic --review # (또는 aic -r)
aic -r strict # 엄격 모드로 심층 점검

# 모든 파일을 staging 후 커밋 메시지 생성
aic --all # (ai-commit --all)
aic -ar   # 짧은 옵션은 묶어 쓸 수 있습니다 (= -a -r)

# 메시지만 출력 (커밋하지 않음, 스크립트용)
aic --print

# 확인 없이 바로 커밋
aic --yes

# 직전 커밋 메시지를 새로 생성하여 수정 (staged 변경분 포함)
aic --amend

# 일반 git commit에서도 AI 메시지가 자동으로 채워지도록 훅 설치
aic --install-hook

# 최신 버전으로 업데이트 / 버전 확인
aic --update
aic --version

# 언어 설정 (한국어/영어)
aic --configure # (ai-commit --configure)

# git alias 설정 (선택사항)
aic --setup # (ai-commit --setup)
git aic  # (git ai-commit)
```

## 🔧 옵션

| 옵션                  | 설명                                                           |
| --------------------- | -------------------------------------------------------------- |
| `--all`, `-a`         | 모든 파일을 staging 후 커밋 메시지 생성                        |
| `--select`, `-s`      | 변경된 파일을 하나씩 선택하여 커밋                             |
| `--review`, `-r`      | 변경사항 사전 점검(코드 리뷰) 및 커밋 본문에 결과 반영 (`light` \| `standard` \| `strict`) |
| `--configure`         | 언어 / AI CLI / 모델 / 기본 리뷰 레벨 / 커밋 스타일 설정 변경  |
| `--provider`          | 이번 실행에만 사용할 AI CLI 지정 (`agy` \| `claude`)           |
| `--print`, `-p`       | 생성된 메시지를 stdout으로만 출력 (커밋하지 않음, 안내는 stderr) |
| `--yes`, `-y`         | 확인 없이 생성된 메시지로 바로 커밋 (Critical 리뷰 시 중단)    |
| `--amend`             | 직전 커밋 메시지를 새로 생성하여 `git commit --amend`          |
| `--setup`             | git alias 설정 (`git aic`)                                     |
| `--unsetup`           | git alias 해제                                                 |
| `--install-hook`      | 현재 저장소에 `prepare-commit-msg` 훅 설치                     |
| `--update`            | GitHub 최신 릴리스로 업데이트 (`-y`면 확인 없이 진행)          |
| `--version`, `-v`     | 설치된 버전 표시                                               |
| `--uninstall-hook`    | aic가 설치한 훅 제거                                           |
| `--help`, `-h`        | 도움말 표시                                                    |

## 🔍 사전 점검 (Review) 및 병렬 분석

커밋 생성 전 `--review` (`-r`) 플래그로 변경사항의 보안/품질을 점검할 수 있습니다.

```bash
aic -r            # 기본 standard 레벨 점검
aic -r light      # 빠른 점검 (시크릿 누출, console.log 잔여물, 치명적 에러)
aic -r strict     # 심층 점검 (클린코드, 성능, 예외 처리, 타입 안정성)
```

- **리뷰와 메시지 동시 생성**: 리뷰가 진행되는 동안 커밋 메시지를 미리 생성하므로 추가 대기 시간이 거의 없습니다.
- **조건부 병렬 분석**: diff가 클 때만 파일을 묶어 병렬로 분석합니다. 작은 변경은 AI 호출 1회로 처리해 CLI 기동 비용을 줄입니다.
- **Critical 보호**: 치명적 문제가 발견되면 기본 선택이 "수정하러 가기"로 바뀌고, `--yes`/`--print`에서는 커밋을 중단합니다.
- **커밋 메시지 자동 반영**: 점검 결과 요약이 커밋 본문(`[Review: <level>]`)에 영구 보존됩니다.

## 🤖 AI CLI 선택 (agy / claude)

커밋 메시지를 생성할 AI CLI를 고를 수 있습니다.

- **`agy`** — Antigravity CLI (Gemini) · 기본값
- **`claude`** — Claude Code CLI

```bash
aic --configure         # 대화형으로 AI CLI + 모델 선택 (글로벌/로컬)
aic --provider claude   # 이번 실행에만 claude 사용
aic --claude            # 위와 동일한 축약형
aic --agy               # 이번 실행에만 agy 사용
```

설정은 글로벌(`~/.gemini-commit-config.json`)과 프로젝트별(`.aicrc`) 양쪽에
`"provider"` 값으로 저장되며, 프로젝트 설정이 글로벌 설정보다 우선합니다.

## ⚙️ 고급 설정

글로벌(`~/.gemini-commit-config.json`) 또는 프로젝트(`.aicrc`) 설정 파일에 다음 키를 직접 추가할 수 있습니다.

| 키                  | 기본값 | 설명                                                  |
| ------------------- | ------ | ----------------------------------------------------- |
| `timeoutSeconds`    | `180`  | AI CLI 응답 대기 시간(초). 초과 시 에디터로 대체      |
| `reviewConcurrency` | `3`    | 병렬 리뷰 시 동시에 실행할 AI CLI 수                   |
| `recentCommits`     | `10`   | 스타일 참고용으로 읽을 최근 커밋 수 (`0`이면 비활성)  |
| `titleMaxLength`    | `72`   | 커밋 제목 길이 경고 기준                              |
| `messageStyle`      | `"detailed"` | `"detailed"`, `"simple"`, `"oneline"` 중 선택 (`aic --configure`에서도 설정 가능) |
| `updateCheck`       | `true` | 실행 시 새 버전 알림 여부                             |

```json
{
  "language": "ko",
  "provider": "claude",
  "model": "haiku",
  "timeoutSeconds": 120,
  "recentCommits": 20
}
```

## 📝 커밋 메시지 형식

`aic --configure`에서 글로벌 또는 프로젝트별로 스타일을 고를 수 있습니다. 설정 파일의 `messageStyle`로 직접 지정해도 됩니다.

| 스타일                 | 형식                                                     |
| ---------------------- | -------------------------------------------------------- |
| `detailed` *(기본값)*  | 제목 + 변경 이유 요약 + 파일별 목록 + `BREAKING CHANGE`  |
| `simple`               | 제목 + 파일별 한 줄                                      |
| `oneline`              | 제목 한 줄만                                             |

기본(`detailed`) 형식은 다음과 같습니다. 항목이 하나뿐인 파일은 한 줄로 표시됩니다.

```
feat(auth): 토큰 기반 인증으로 전환

세션 만료 시 무효화가 되지 않던 문제로 세션 인증을 JWT로 교체함.

src/auth.ts:
- JWT access 토큰 발급 및 검증 로직 구현
- refresh 토큰으로 만료된 토큰 갱신

src/ui/Login.vue: 로그인 오류 메시지 표시

BREAKING CHANGE: /api/login 응답 형식 변경
```

## ⬆️ 업데이트

```bash
aic --update      # 최신 릴리스 확인 → 릴리스 노트 표시 → 설치
aic --update -y   # 확인 없이 바로 설치
```

- [GitHub Releases](https://github.com/sonsation/gemini-commit-assistant/releases)에 첨부된 패키지(`.tgz`)를 `npm install -g`로 설치합니다.
- `aic`를 실행할 때 새 버전이 있으면 알려줍니다 (최대 12시간에 한 번 확인). `updateCheck: false` 또는 환경변수 `AIC_NO_UPDATE_CHECK=1`로 끌 수 있습니다.
- 권한 오류가 나면 직접 실행할 명령어를 안내합니다.

## 🪝 git 훅 연동

```bash
aic --install-hook     # .git/hooks/prepare-commit-msg 설치
git commit             # 에디터에 AI 메시지가 미리 채워짐
aic --uninstall-hook   # 제거
```

- `-m`, `-F`, merge, squash, amend 커밋에서는 동작하지 않으며, AI 실패 시에도 커밋을 막지 않습니다.
- 다른 도구가 설치한 기존 훅은 덮어쓰지 않습니다.

## 💰 비용상 이점

**Gemini CLI 개인 계정 (권장):**

- **60회/분 + 1,000회/일** - 무료
- API 키 방식보다 10배 높은 제한
- 팀 전체 사용 가능

**API 키 방식:**

- 일일 100회만 무료 - 제한적

## 📋 요구사항

- Node.js 16.0.0+
- Git 2.0+
- 다음 지원 AI CLI 중 하나 이상 설치 및 로그인:
  - **Antigravity CLI (`agy`)** (기본값, Gemini)
  - **Claude Code CLI (`claude`)**

## 🛠️ 설정

사용하기 전 원하는 AI CLI를 설치하고 로그인해주세요:

- **Antigravity (Gemini):** `agy` CLI 설치 및 로그인 확인
- **Claude Code:** `claude` CLI 설치 및 로그인 확인 (`npm install -g @anthropic-ai/claude-code`)

## 🎯 예시

**한국어 모드:**

```bash
aic
# 🤖 AI 커밋 메시지 생성기 (Gemini 기반)
# "feat: 사용자 인증 시스템 구현"
```

**영어 모드:**

```bash
aic
# 🤖 AI Commit CLI - AI-powered commit message generator
# "feat: Implement user authentication system"
```

## 📄 라이센스

MIT License
