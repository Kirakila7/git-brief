---
name: git-brief
description: Generate minimalist executive engineering daily/weekly work briefs, 4-slide KPI visual cards, 6-channel team reports (Feishu/DingTalk/WeCom/Slack/Discord/QQ), and moderated open-source community feedback triage at zero extra LLM API cost. Use when asked to write a work report, engineering brief, release changelog, multi-repo summary, or collect and classify community feedback.
---

# git-brief — Minimalist Engineering Brief & Open-Source Feedback Loop Skill

Zero-dependency, zero-mascot Node.js (>=20) toolkit that turns local single-repo or multi-repo git commits into executive daily/weekly work briefs, KPI visual cards, team webhook reports, and a moderated open-source community feedback loop.

## Workflow (Zero Extra LLM API Cost)

### Step 1: Gather Local Git Evidence
Run read-only git checks in the target repository (or pass `--scan-dir <dir>` / `--all-watched` for multi-repo rollups):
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

"${BRIEF_CMD[@]}" generate \
  --open \
  --highlight "Shipped executive KPI report cards and multi-repo aggregation" \
  --pitfall "Isolated external community feedback against prompt injection" \
  --next "Follow up on top P0/P1 community issues"
```

### Step 4: Team Dispatch & Open-Source Feedback Loop (Safe `dryRun` Default)
All outbound commands default to safe `dryRun=true`. Always preview first and add `--execute` only after explicit user confirmation.

1. **Send Daily / Weekly Team Report** (Feishu / DingTalk / WeCom / Slack / Discord / QQ):
   ```bash
   "${BRIEF_CMD[@]}" send-report --channel feishu --period daily
   # Execute only after user confirmation:
   "${BRIEF_CMD[@]}" send-report --channel feishu --period daily --execute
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
