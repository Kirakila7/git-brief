# git-brief

[![Version](https://img.shields.io/badge/release-v1.0.0-2563EB?style=flat-square)](https://github.com/Kirakila7/git-brief/releases)
[![Zero Dependencies](https://img.shields.io/badge/runtime_dependencies-0-10B981?style=flat-square)](./package.json)
[![Package Size](https://img.shields.io/badge/package_size-%3C100KB-0F172A?style=flat-square)](./package.json)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square)](https://nodejs.org)
[![License](https://img.shields.io/badge/license-MIT-64748B?style=flat-square)](./LICENSE)

**Minimalist, zero-dependency engineering daily/weekly work briefs, KPI visual report cards, 6-channel team webhooks, and open-source community feedback triage loop.**

> 极简办公 & 开源社区维护专用版：**不到 100 KB、零外部运行时依赖、零二次元形象**，直接适用于公司研发日报/周报、技术团队同步、开源社区意见审查与闭环迭代。
>
> ✨ Looking for the playful **AI-girl comic Build-in-Public edition** (Xiaohongshu / Douyin / Bilibili 4-slide comic carousels)? Check out sister repo **[Kirakila7/dsh-plugin-devlog-poster](https://github.com/Kirakila7/dsh-plugin-devlog-poster)**.

---

## Why `git-brief`?

- **Clean Executive Visuals (Zero Clutter, Zero Mascots)**: Generates crisp `1080×1440` 4-slide KPI briefs and `1600×900` landscape work cards ready for Slack, Feishu, DingTalk, LinkedIn, or exec standups.
- **Single & Multi-Repo Rollups**: Aggregate every repository you touched today or this week via `--scan-dir ~/workspace`, `--repos`, or `--all-watched`.
- **6-Channel Team Webhooks**: Safe dry-run preview + `--execute` dispatch to **Feishu, DingTalk, WeCom, Slack, Discord, and QQ (OneBot v11)**.
- **Open-Source Community Feedback Loop (`feedback`)**:
  - Collects public discussions from **GitHub, Reddit, Dev.to, Bluesky** (zero API key for public reads) plus local **JSON / CSV / TXT** exports.
  - **Security Moderation Gate**: Isolates prompt-injection attempts, redacts accidentally leaked API keys/emails/phone numbers, filters spam/low-signal noise, deduplicates cross-platform requests, and escalates repeated requests (`P2 → P1`).
  - **6-Category Triage**: `bug` / `feature` / `ux_docs` / `question` / `praise` / `spam_noise` + `1080×1440` KPI card + GitHub Issue dry-run drafts + `--from-feedback` seeding into your next brief!
- **Zero Extra LLM API Cost Inside AI Agents**: Ships as a portable Agent Skill (`skills/git-brief/SKILL.md`) for Antigravity, Codex, Claude Code, Cursor, and Gemini CLI — plus optional CLI `--ai` mode (`DEEPSEEK` / `OPENAI` / `GEMINI` / `ANTHROPIC`).

---

## ⚡ 30-Second Quick Start

```bash
# 1. Generate a clean executive work brief + 4-slide KPI deck and open preview.html
npx -y github:Kirakila7/git-brief generate --open

# 2. Aggregate multiple active git repos into a daily team report (safe dry-run)
npx -y github:Kirakila7/git-brief send-report --scan-dir ~/workspace --channel feishu --period daily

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
Git Commits (Single / Multi-Repo)
   │
   ▼
git-brief generate  ──▶  4-Slide KPI Brief (1080×1440) + 16:9 Card + preview.html
                    ──▶  Team Report (Feishu / DingTalk / WeCom / Slack / Discord / QQ)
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
| `git-brief generate [--open] [--ai]` | Generate executive brief, 4-slide KPI deck, 16:9 card & lightweight `preview.html` |
| `git-brief send-report --channel <ch> [--execute]` | Format & send daily/weekly report (`feishu\|dingtalk\|wecom\|slack\|discord\|qq_onebot`) |
| `git-brief feedback [--gh-repo ...] [--url ...] [--import ...]` | Collect, moderate, classify community feedback & draft GitHub Issues |
| `git-brief publish-github [--mode devlog_file\|release] [--execute]` | Append `DEVLOG.md` or create GitHub Release via `gh` |
| `git-brief publish-global --platform <p> [--execute]` | Publish to `devto`, `bluesky`, or open zero-key intents for `x`, `reddit`, `linkedin` |
| `git-brief config show\|set\|reset [--local]` | Manage `~/.git-brief/config.json` or `.git-brief.json` (secrets auto-masked) |
| `git-brief doctor [--json]` | Check Node >= 20, git status, watched repos, optional AI key & `gh` CLI |

All state-changing commands default to **`dryRun = true`** and require explicit `--execute`.

---

## License

MIT © [Kirakila7](https://github.com/Kirakila7)
