# git-brief

[![Version](https://img.shields.io/badge/release-v2.2.0-2563EB?style=flat-square)](https://github.com/Kirakila7/git-brief/releases)
[![Zero Dependencies](https://img.shields.io/badge/runtime_dependencies-0-10B981?style=flat-square)](./package.json)
[![Package Size](https://img.shields.io/badge/package_size-%3C100KB-0F172A?style=flat-square)](./package.json)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-64748B?style=flat-square)](./LICENSE)

**Product-grade, zero-dependency engineering workplace application (Interactive Local Web Studio + CLI) for daily/weekly/standup/exec/release/perf work briefs, engineering analytics, HMAC-signed 6-channel team webhooks, monthly/quarterly history rollups, and open-source community feedback triage.**

> 企业级极简办公工作应用（**本地交互式 Web 工作台 + CLI**）：**不到 100 KB、零外部运行时依赖、零二次元形象、可完全离线运行于内网**，覆盖个人/团队日报周报、晨会站会、向上汇报、版本发布说明、季度绩效自评（OKR 举证）、飞书/钉钉加签推送与开源社区反馈闭环。
>
> ✨ Looking for the playful **AI-girl comic Build-in-Public edition** (Xiaohongshu / Douyin / Bilibili 4-slide comic carousels)? Check out sister repo **[Kirakila7/dsh-plugin-devlog-poster](https://github.com/Kirakila7/dsh-plugin-devlog-poster)**.

---

## ✨ What's Inside `v2.0.0` (Product-Grade Workplace Edition)

### 1. Interactive Local Web Application (`git-brief serve --open`)
- Pure `node:http` local **Workplace Engineering Studio** (`http://127.0.0.1:3845`, zero external CDN/assets — works 100% offline inside corporate intranets).
- **Brief Studio**: Live window/template/author/redaction controls, inline editable Highlights / Risks / Next Actions, Engineering Insights (Commit Type Breakdown, Module Hotspots, Hygiene Signals), Rendered Email HTML preview, 4-Slide KPI Deck (`1080×1440`) & `16:9` Card, CSV download, Save Bundle, and Print-to-PDF.
- **Team Dispatch Panel**: Inspect exact JSON payloads (Feishu Interactive Card / Slack Block Kit / DingTalk / WeCom / Discord / QQ) in safe Dry-Run mode before clicking **Confirm & Send**.
- **Feedback Triage & History Rollup**: Paste raw community comments to moderate & classify live, or merge recorded briefs into a 30/90-day executive rollup with one click.
- **Hardened Local Security**: Localhost-only binding (`127.0.0.1`), `Host` & cross-origin `POST` checks, 512 KB body limit, and masked secrets across all API responses.

### 2. Smart Calendar Windows & Engineering Analytics (`--range`, `--until`)
- Workplace presets: `today`, `yesterday`, `this-week`, `last-week`, `this-month`, `last-month`, `this-quarter`, `last-tag` (auto-resolves `<lastTag>..HEAD`), plus custom `--since` / `--until` sprint bounds.
- Personal vs. Team Scope (`--author me|<name|email>`): Author-scoped `--numstat` diff stats + team `authorBreakdown`.
- Analytics Engine: Conventional Commit breakdown, active days, top module/directory hotspots, PR & Jira/Linear (`PROJ-123`) ticket extraction + clickable `--ticket-base-url` links, breaking-change detection, and dirty worktree warnings.

### 3. 6 Audience-Ready Templates + Enterprise Exports
| Template | Best For |
| --- | --- |
| `daily` | 研发日报（含模块热点与工单链接） |
| `weekly` | 研发周报（含 Conventional Commits 分类、跨仓汇总） |
| `standup` | 30 秒晨会站会（昨日完成 / 今日计划 / 卡点与协调） |
| `exec` | 老板 / PM 向上汇报（业务交付摘要、风险与里程碑） |
| `release` | 版本发布说明（Keep a Changelog 风格：Breaking / Features / Fixes / Contributors） |
| `perf` | 季度 / 周期绩效自评与 OKR 举证（核心交付、技术攻坚、量化代码与工单证据） |

Exports **Markdown**, **Plain Text**, **Outlook/Gmail-ready Email HTML (`work-email.html`)**, **RFC 4180 CSV with spreadsheet formula-injection guard (`commits.csv`)**, **4-Slide KPI Deck (`1080×1440`)**, **`16:9` Work Card**, and **Print-to-PDF `preview.html`**.

### 4. Enterprise Security, Profiles, Init & History Rollups
- **HMAC-SHA256 Webhook Signing (`--secret` / `reportSecret`)**: Native Feishu & DingTalk bot signature verification via Node `node:crypto`.
- **Internal Redaction (`--redact-internal`)**: Masks RFC1918 private IPs, `.internal`/`.corp`/`.local`/`.lan`/`.intranet` hostnames, and leaked API tokens (`SANITIZED ✓` badge on visual cards).
- **Named Profiles (`--profile work|oss`)**: Switch cleanly between corporate Feishu (`--author me`, `--redact-internal`, Jira) and open-source Slack/GitHub presets via `git-brief config profile`.
- **One-Command Onboarding (`git-brief init --with-ci`)**: Generates `.git-brief.json`, ready-to-paste cron schedule snippet, and optional `.github/workflows/git-brief-weekly.yml`.
- **Brief History & Monthly/Quarterly Rollups (`git-brief history rollup --days 30`)**: Automatically archives generated briefs and rolls them up into monthly/quarterly leadership reports.

### 5. Opt-In Local AI Agent Activity Collector (`--include-agents`)
- Pure local, read-only scanner (opt-in via `--include-agents` or the Studio **Advanced** toggle) that summarizes non-commit work from **Antigravity**, **DSH**, **Claude Code**, and **Codex** sessions in the selected time window.
- Automatically filters small talk, masks secrets/emails/phone numbers/local home paths, and merges AI-assisted work with git commits (even on **0-commit** planning/debugging days).

### 6. Open-Source Community Feedback Triage Loop (`git-brief feedback`)
- Collects public discussions from **GitHub, Reddit, Dev.to, Bluesky** + local JSON/CSV/TXT exports.
- **Security Moderation Gate**: Isolates prompt-injection attempts, redacts leaked secrets/emails/phones, filters spam/noise, deduplicates cross-platform requests, classifies into 6 categories (`P0–P3`), drafts GitHub Issues, and feeds approved seeds into `--from-feedback`.

---

## ⚡ 30-Second Quick Start

```bash
# 1. Launch the Interactive Local Workplace Web Studio (zero dependencies, 100% offline-ready)
npx -y github:Kirakila7/git-brief serve --open

# 2. Initialize project defaults + GitHub Actions weekly automation workflow
npx -y github:Kirakila7/git-brief init --channel feishu --author me --redact-internal --with-ci

# 3. Morning standup (only YOUR commits -> Feishu Interactive Card, safe dry-run)
npx -y github:Kirakila7/git-brief send-report --author me --template standup --range today --channel feishu

# 4. Quarterly performance self-review / OKR evidence report across workspace repos
npx -y github:Kirakila7/git-brief generate --template perf --range this-quarter --author me --scan-dir ~/workspace --open

# 5. Release changelog since last git tag
npx -y github:Kirakila7/git-brief generate --template release --range last-tag --open

# 6. Roll up the last 30 days of recorded briefs into a monthly executive summary
npx -y github:Kirakila7/git-brief history rollup --days 30 --template exec
```

### Install as a Universal Agent Skill / Extension (Zero Extra LLM API Cost)
```bash
npx skills add Kirakila7/git-brief
```
Works natively with **Google Antigravity** (`plugin.json`), **OpenAI Codex** (`.codex-plugin/plugin.json`), **Gemini CLI** (`gemini-extension.json`), **Claude Code**, and **Cursor**.

---

## CLI Reference

| Command | Purpose |
| --- | --- |
| `git-brief serve\|app [--port 3845] [--open] [--profile <name>]` | Launch interactive local Workplace Studio web app (`127.0.0.1` only) |
| `git-brief init [--channel ...] [--author me] [--redact-internal] [--with-ci]` | Initialize `.git-brief.json` + cron snippet + optional GitHub Actions workflow |
| `git-brief generate [--template daily\|weekly\|standup\|exec\|release\|perf] [--range <preset>] [--author me] [--redact-internal] [--open]` | Generate complete brief bundle (`work-*.md`, `work-email.html`, `commits.csv`, 4-slide KPI deck, `preview.html`) |
| `git-brief send-report --channel <ch> [--secret <hmac>] [--template ...] [--execute]` | Preview or send HMAC-signed rich cards (`feishu\|slack\|dingtalk\|wecom\|discord\|qq_onebot`) |
| `git-brief history [list\|rollup] [--days 30] [--template exec\|perf]` | View archived briefs or merge past 30/90 days into an executive rollup |
| `git-brief feedback [--gh-repo ...] [--url ...] [--import ...] [--create-issues]` | Collect, moderate, classify community feedback & draft GitHub Issues |
| `git-brief config show\|set\|reset\|profile [list\|set\|use\|delete]` | Manage global/local config & named workplace profiles (secrets auto-masked) |
| `git-brief doctor [--profile <name>] [--json]` | Verify Node >= 20, git repo, last tag, profiles, optional AI key & `gh` CLI |

All state-changing commands default to **`dryRun = true`** and require explicit `--execute`.

---

## License

MIT © [Kirakila7](https://github.com/Kirakila7)
