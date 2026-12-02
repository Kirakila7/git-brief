---
name: git-brief
description: Product-grade zero-dependency workplace engineering brief studio (interactive local web app + CLI): daily/weekly/standup/exec/release/perf reports, smart calendar windows (today/this-week/last-week/this-quarter/last-tag), personal --author filtering, Jira/Linear ticket links, --redact-internal sanitization, HMAC-signed Feishu/DingTalk & Slack Block Kit cards, CSV/Email/PDF exports, named profiles, history rollups, and moderated open-source feedback triage at zero extra LLM API cost. Use when asked to write a work report, morning standup, executive brief, release notes, performance self-review, launch the workplace studio, or collect and classify community feedback.
---

# git-brief — Product-Grade Engineering Workplace Studio & Feedback Loop Skill

Zero-dependency, zero-mascot Node.js (>=20) workplace application (Local Web Studio + CLI) that turns single-repo or multi-repo git activity into audience-ready engineering briefs, analytics, signed team webhook cards, CSV/Email/PDF deliverables, monthly/quarterly history rollups, and moderated community feedback triage.

## Workflow (Zero Extra LLM API Cost)

### Step 1: Gather Local Git Evidence
Run read-only git checks in the target repository (or let `git-brief` scan multiple repos with `--scan-dir <dir>` / `--all-watched`):
```bash
git status --short
git log --since="24 hours ago" --stat
```

### Step 2: Distill Executive Bullets Using Your Own Reasoning
Synthesize factual, concise engineering bullets strictly grounded in observed commits/diffs (never invent metrics or features):
- `--highlight` (3–5 items): Concrete shipped deliverables and measurable engineering outcomes.
- `--pitfall` (1–3 items): Real risks, bugs, or trade-offs resolved.
- `--next` (1–3 items): Clear next actions or milestones.

### Step 3: Resolve CLI & Run Workplace Commands
```bash
if command -v git-brief >/dev/null 2>&1; then
  BRIEF_CMD=(git-brief)
elif [ -f ./src/cli.js ] && [ -f ./skills/git-brief/SKILL.md ]; then
  BRIEF_CMD=(node ./src/cli.js)
else
  BRIEF_CMD=(npx -y github:Kirakila7/git-brief)
fi
```

1. **Launch Interactive Local Workplace Web Studio** (`http://127.0.0.1:3845`, offline-ready):
   ```bash
   "${BRIEF_CMD[@]}" serve --open
   ```
2. **Generate Complete Executive Brief Bundle** (`work-*.md`, `work-email.html`, `commits.csv`, 4-slide KPI deck, printable `preview.html`):
   ```bash
   "${BRIEF_CMD[@]}" generate \
     --open \
     --author me \
     --template daily \
     --range today \
     --redact-internal \
     --highlight "Shipped executive KPI report cards and multi-repo analytics" \
     --pitfall "Isolated external community feedback against prompt injection" \
     --next "Roll out weekly signed Feishu dispatches"
   ```
3. **Supported Templates & Smart Ranges**:
   - `--template daily|weekly|standup|exec|release|perf` (`perf` builds a structured OKR / quarterly self-review draft; `release` builds Keep-a-Changelog release notes).
   - `--range today|yesterday|this-week|last-week|this-month|last-month|this-quarter|last-tag` and `--until <date>`.
   - `--profile <name>` to switch between named workspace configs (e.g., `work` vs `oss`).
   - `--ticket-base-url https://jira.example.com/browse` to auto-link `PROJ-123` tickets.
   - `--redact-internal` to mask private RFC1918 IPs, `.internal`/`.corp`/`.local` hostnames, and leaked secrets.
   - `--include-agents` (opt-in, local read-only) to merge sanitized non-commit work summaries from Antigravity, DSH, Claude Code, and Codex sessions.
   - `--lang zh|en` and `--preset standup|daily-me|weekly-team|exec-safe|release|perf-q` for instant bilingual workplace presets.

### Step 4: Safe Team Dispatch, Onboarding, History Rollup & Feedback Loop
All outbound commands default to safe `dryRun=true`. Always preview first and add `--execute` only after explicit user confirmation.

1. **Send Signed Team Report** (Feishu Interactive Card + HMAC-SHA256, Slack Block Kit, DingTalk HMAC-SHA256, WeCom, Discord, QQ):
   ```bash
   "${BRIEF_CMD[@]}" send-report --author me --template standup --range today --channel feishu
   # Execute only after user confirmation:
   "${BRIEF_CMD[@]}" send-report --author me --template standup --range today --channel feishu --execute
   ```
2. **Workspace Init & Monthly/Quarterly History Rollups**:
   ```bash
   "${BRIEF_CMD[@]}" init --channel feishu --author me --redact-internal --with-ci
   "${BRIEF_CMD[@]}" history rollup --days 30 --template exec
   ```
3. **Collect, Moderate & Classify Open-Source Community Feedback**:
   ```bash
   "${BRIEF_CMD[@]}" feedback --gh-repo <owner/repo> --channel slack --create-issues
   "${BRIEF_CMD[@]}" generate --from-feedback out/feedback/<latest-dir> --open
   ```
