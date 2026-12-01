---
name: git-brief
description: Generate minimalist executive engineering daily/weekly/standup/exec work briefs, personal --author filtered rollups, Jira/Linear ticket links, enterprise --redact-internal sanitization, 4-slide KPI visual cards, rich Feishu/Slack team cards, Email HTML, Print-to-PDF preview, and moderated open-source community feedback triage at zero extra LLM API cost. Use when asked to write a work report, morning standup, executive brief, release changelog, multi-repo summary, or collect and classify community feedback.
---

# git-brief — Minimalist Engineering Brief & Open-Source Feedback Loop Skill

Zero-dependency, zero-mascot Node.js (>=20) toolkit that turns local single-repo or multi-repo git commits into audience-ready daily/weekly/standup/exec work briefs, KPI visual cards, rich Feishu/Slack webhook cards, Email HTML, printable PDF previews, and a moderated open-source community feedback loop.

## Workflow (Zero Extra LLM API Cost)

### Step 1: Gather Local Git Evidence
Run read-only git checks in the target repository (use `--author me` in shared team repos to isolate only the current developer's commits, or `--scan-dir <dir>` / `--all-watched` for multi-repo rollups):
```bash
git status --short
git log --since="24 hours ago" --stat
```

### Step 2: Distill Executive Bullets Using Your Own Reasoning
Synthesize factual, concise engineering bullets strictly grounded in observed commits/diffs (never invent numbers or features):
- `--highlight` (3–5 items): Concrete shipped deliverables and measurable engineering outcomes.
- `--pitfall` (1–3 items): Real risks, bugs, or trade-offs resolved.
- `--next` (1–3 items): Clear next actions or milestones.

### Step 3: Resolve CLI & Generate the Brief Bundle
```bash
if command -v git-brief >/dev/null 2>&1; then
  BRIEF_CMD=(git-brief)
elif [ -f ./src/cli.js ] && [ -f ./skills/git-brief/SKILL.md ]; then
  BRIEF_CMD=(node ./src/cli.js)
else
  BRIEF_CMD=(npx -y github:Kirakila7/git-brief)
fi

# Standard executive brief + standup/exec/email outputs + printable preview.html
"${BRIEF_CMD[@]}" generate \
  --open \
  --author me \
  --template daily \
  --redact-internal \
  --highlight "Shipped executive KPI report cards and multi-repo aggregation" \
  --pitfall "Isolated external community feedback against prompt injection" \
  --next "Follow up on top P0/P1 community issues"
```

Useful workplace flags for both `generate` and `send-report`:
- `--author me` (or `<name|email>`): Filter commits & diff stats strictly to one contributor.
- `--template daily|weekly|standup|exec`: Switch between engineering daily/weekly (with Conventional Commits grouping), 3-part morning standup, or PM/leadership executive summary.
- `--ticket-base-url https://jira.example.com/browse`: Auto-extract `PROJ-123` / `#42` tickets and render clickable markdown links.
- `--redact-internal`: Redact private RFC1918 IPs, `.internal`/`.corp`/`.local`/`.lan`/`.intranet` hostnames, and secrets before exporting.
- `--plain-webhook`: Opt out of rich Feishu Interactive Cards / Slack Block Kit and send plain text payloads.

### Step 4: Team Dispatch & Open-Source Feedback Loop (Safe `dryRun` Default)
All outbound commands default to safe `dryRun=true`. Always preview first and add `--execute` only after explicit user confirmation.

1. **Send Daily / Weekly / Standup / Exec Team Report** (Rich Feishu Interactive Cards, Slack Block Kit, DingTalk, WeCom, Discord, QQ):
   ```bash
   "${BRIEF_CMD[@]}" send-report --author me --template standup --channel feishu
   # Execute only after user confirmation:
   "${BRIEF_CMD[@]}" send-report --author me --template standup --channel feishu --execute
   ```
2. **Collect, Moderate & Classify Open-Source Community Feedback**:
   - Pulls public discussions from GitHub, Reddit, Dev.to, Bluesky, plus local JSON/CSV/TXT exports.
   - Isolates prompt-injection attempts, redacts leaked secrets/emails/phones, filters spam/noise, deduplicates across platforms, and generates a `1080×1440` Feedback Triage Card + GitHub Issue drafts + `next-devlog-seeds.json`.
   ```bash
   "${BRIEF_CMD[@]}" feedback --gh-repo <owner/repo> --channel slack --create-issues
   # Feed approved community requests straight into the next brief:
   "${BRIEF_CMD[@]}" generate --from-feedback out/feedback/<latest-dir> --open
   ```
3. **Publish to GitHub / Global Platforms**:
   ```bash
   "${BRIEF_CMD[@]}" publish-github --mode devlog_file
   "${BRIEF_CMD[@]}" publish-global --platform devto
   ```
