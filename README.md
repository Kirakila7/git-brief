# git-brief

[![Version](https://img.shields.io/badge/release-v1.1.0-2563EB?style=flat-square)](https://github.com/Kirakila7/git-brief/releases)
[![Zero Dependencies](https://img.shields.io/badge/runtime_dependencies-0-10B981?style=flat-square)](./package.json)
[![Package Size](https://img.shields.io/badge/package_size-%3C100KB-0F172A?style=flat-square)](./package.json)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-64748B?style=flat-square)](./LICENSE)

**Minimalist, zero-dependency engineering daily/weekly work briefs, standup & executive templates, KPI visual report cards, rich Feishu/Slack team webhooks, and open-source community feedback triage loop.**

> 极简办公 & 开源社区维护专用版：**不到 100 KB、零外部运行时依赖、零二次元形象**，直接适用于公司研发个人日报/周报、站会同步、向上汇报、内部脱敏与开源社区意见审查闭环。
>
> ✨ Looking for the playful **AI-girl comic Build-in-Public edition** (Xiaohongshu / Douyin / Bilibili 4-slide comic carousels)? Check out sister repo **[Kirakila7/dsh-plugin-devlog-poster](https://github.com/Kirakila7/dsh-plugin-devlog-poster)**.

---

## Why `git-brief`?

- **Personal vs. Team Scope (`--author me|<name|email>`)**: Automatically resolves your local `git config user.email`/`user.name` when writing personal daily/weekly reports in shared company repos, computing author-scoped diff stats (`--numstat`) plus team `authorBreakdown` rollups.
- **4 Audience-Ready Report Templates (`--template daily|weekly|standup|exec`)**:
  - `daily` / `weekly`: Engineering reports with automatic **Conventional Commits categorization** (`feat` / `fix` / `perf|refactor` / `docs|test` / `other`).
  - `standup`: Crisp 3-section morning standup (`昨日完成` / `今日计划` / `卡点 / 需协调`).
  - `exec`: Stakeholder / PM / leadership summary focused on deliverables, risks, and milestones.
- **Automatic Ticket Extraction & Linkification (`--ticket-base-url`)**: Detects Jira/Linear IDs (`PROJ-123`) and GitHub Issues (`#42`) from branch names, commits, and highlights, turning them into clickable markdown links.
- **Enterprise Redaction Switch (`--redact-internal`)**: Strips RFC1918 private IPs (`10.x`, `172.16-31.x`, `192.168.x`), internal corporate hostnames (`.internal`, `.corp`, `.local`, `.lan`, `.intranet`), and leaked secrets/tokens before generating reports or visuals.
- **Rich Team Cards + Print-to-PDF & Email HTML**:
  - Upgrades **Feishu** to Interactive Cards (`msg_type: 'interactive'`) and **Slack** to **Block Kit** (`header` + `section` + `context`), with `--plain-webhook` fallback — plus DingTalk, WeCom, Discord, and QQ (OneBot v11).
  - Generates `work-standup.md`, `work-exec.md`, `work-email.html` (ready for Outlook/Gmail/Foxmail), and `@media print` **Print / PDF** export inside `preview.html`.
- **Clean Executive Visuals (Zero Clutter, Zero Mascots)**: Crisp `1080×1440` 4-slide KPI briefs and `1600×900` landscape work cards.
- **Single & Multi-Repo Rollups**: Aggregate every repository you touched today or this week via `--scan-dir ~/workspace`, `--repos`, or `--all-watched`.
- **Open-Source Community Feedback Loop (`feedback`)**:
  - Collects public discussions from **GitHub, Reddit, Dev.to, Bluesky** (zero API key for public reads) plus local **JSON / CSV / TXT** exports.
  - **Security Moderation Gate**: Isolates prompt-injection attempts, redacts accidentally leaked API keys/emails/phone numbers, filters spam/low-signal noise, deduplicates cross-platform requests, and escalates repeated requests (`P2 → P1`).
  - **6-Category Triage**: `bug` / `feature` / `ux_docs` / `question` / `praise` / `spam_noise` + `1080×1440` KPI card + GitHub Issue dry-run drafts + `--from-feedback` seeding into your next brief!
- **Zero Extra LLM API Cost Inside AI Agents**: Ships as a portable Agent Skill (`skills/git-brief/SKILL.md`) for Antigravity, Codex, Claude Code, Cursor, and Gemini CLI — plus optional CLI `--ai` mode (`DEEPSEEK` / `OPENAI` / `GEMINI` / `ANTHROPIC`).

---

## ⚡ 30-Second Quick Start

```bash
# 1. Personal morning standup from only YOUR commits (safe dry-run -> Feishu Interactive Card)
npx -y github:Kirakila7/git-brief send-report --author me --template standup --channel feishu

# 2. Executive / PM weekly brief across multiple repos with Jira ticket links & internal redaction
npx -y github:Kirakila7/git-brief generate \
  --scan-dir ~/workspace --since "7 days ago" \
  --template exec --ticket-base-url https://jira.example.com/browse --redact-internal --open

# 3. Collect, moderate, and classify open-source community feedback
npx -y github:Kirakila7/git-brief feedback --gh-repo owner/repo --channel slack --create-issues

# 4. Feed approved community requests directly into your next engineering brief
npx -y github:Kirakila7/git-brief generate --from-feedback out/feedback/<latest-dir> --open
```

### Install as a Universal Agent Skill / Extension
- **Agent Skills** (Claude Code / Cursor / Antigravity / Codex):
  ```bash
  npx skills add Kirakila7/git-brief
  ```
- **Google Antigravity**: `plugin.json` + `skills/git-brief/`
- **OpenAI Codex**: `.codex-plugin/plugin.json` + `skills/git-brief/`
- **Gemini CLI**: `gemini-extension.json`

---

## Architecture & Closed Loop

```text
Git Commits (Single / Multi-Repo, Optional --author me & --redact-internal)
   │
   ▼
git-brief generate  ──▶  4-Slide KPI Brief (1080×1440) + 16:9 Card + Print/PDF preview.html
                    ──▶  work-standup.md + work-exec.md + work-email.html (Ticket Auto-Linked)
                    ──▶  Rich Team Cards (Feishu Interactive / Slack Block Kit / DingTalk / WeCom / Discord / QQ)
                    ──▶  External Channels (GitHub / LinkedIn / Dev.to / X / Reddit / Bluesky)
   │
   ▼  (Community replies & issues arrive)
git-brief feedback  ──▶  Security Moderation (Prompt Injection / PII Redact / Spam Filter)
                    ──▶  Cross-Platform Dedup + 6-Category Triage (P0–P3)
                    ──▶  Feedback KPI Card + Team Dispatch + GitHub Issue Drafts
                    ──▶  next-devlog-seeds.json ──▶ git-brief generate --from-feedback
```

---

## CLI Reference

| Command | Purpose |
| --- | --- |
| `git-brief generate [--open] [--author me] [--template daily\|weekly\|standup\|exec] [--ticket-base-url URL] [--redact-internal] [--ai]` | Generate executive brief, 4-slide KPI deck, 16:9 card, `work-standup.md`, `work-exec.md`, `work-email.html` & printable `preview.html` |
| `git-brief send-report --channel <ch> [--author me] [--template daily\|weekly\|standup\|exec] [--ticket-base-url URL] [--redact-internal] [--plain-webhook] [--execute]` | Format & send rich team cards (`feishu\|dingtalk\|wecom\|slack\|discord\|qq_onebot`) |
| `git-brief feedback [--gh-repo ...] [--url ...] [--import ...]` | Collect, moderate, classify community feedback & draft GitHub Issues |
| `git-brief publish-github [--mode devlog_file\|release] [--execute]` | Append `DEVLOG.md` or create GitHub Release via `gh` |
| `git-brief publish-global --platform <p> [--execute]` | Publish to `devto`, `bluesky`, or open zero-key intents for `x`, `reddit`, `linkedin` |
| `git-brief config show\|set\|reset [--local]` | Manage `~/.git-brief/config.json` or `.git-brief.json` (`defaultAuthor`, `defaultTemplate`, `ticketBaseUrl`, `redactInternal`, webhook URLs; secrets auto-masked) |
| `git-brief doctor [--json]` | Check Node >= 20, git status, watched repos, optional AI key & `gh` CLI |

All state-changing commands default to **`dryRun = true`** and require explicit `--execute`.

---

## License

MIT © [Kirakila7](https://github.com/Kirakila7)
