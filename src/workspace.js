import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { collectGitContext } from './git-context.js';
import { saveConfig, validateConfigPatch } from './config.js';
import { formatWorkReport } from './work-report.js';

export const DEFAULT_HISTORY_PATH = join(homedir(), '.git-brief', 'history.jsonl');

export function recordHistoryEntry(entry = {}, { historyPath = DEFAULT_HISTORY_PATH } = {}) {
  const clean = {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    type: entry.type || 'generate',
    projectName: entry.projectName || '',
    branch: entry.branch || '',
    template: entry.template || 'daily',
    channel: entry.channel || '',
    authorFilter: entry.authorFilter || '',
    rangeLabel: entry.rangeLabel || '',
    stats: entry.stats || { filesChanged: 0, insertions: 0, deletions: 0 },
    commitCount: Number(entry.commitCount) || 0,
    tickets: Array.isArray(entry.tickets) ? entry.tickets.slice(0, 12) : [],
    highlights: Array.isArray(entry.highlights) ? entry.highlights.slice(0, 8) : [],
    pitfalls: Array.isArray(entry.pitfalls) ? entry.pitfalls.slice(0, 4) : [],
    nextSteps: Array.isArray(entry.nextSteps) ? entry.nextSteps.slice(0, 6) : [],
    bundleDir: entry.bundleDir || '',
    dryRun: entry.dryRun,
  };
  try {
    mkdirSync(dirname(historyPath), { recursive: true });
    appendFileSync(historyPath, JSON.stringify(clean) + '\n', 'utf8');
  } catch {
    // Non-fatal in read-only environments
  }
  return clean;
}

function readBundleEntries(outputDir) {
  const absOut = resolve(outputDir || 'out');
  if (!existsSync(absOut)) return [];
  const items = [];
  let entries = [];
  try {
    entries = readdirSync(absOut, { withFileTypes: true });
  } catch {
    return [];
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const dir = join(absOut, e.name);
    const manifestPath = join(dir, 'bundle.json');
    if (!existsSync(manifestPath)) continue;
    try {
      const m = JSON.parse(readFileSync(manifestPath, 'utf8'));
      const ctx = m.context || {};
      const st = statSync(manifestPath);
      items.push({
        id: e.name,
        timestamp: ctx.collectedAt || new Date(st.mtimeMs).toISOString(),
        type: 'generate',
        projectName: ctx.projectName || e.name,
        branch: ctx.branch || '',
        template: m.workReport?.template || 'daily',
        channel: '',
        authorFilter: ctx.authorFilter || '',
        rangeLabel: ctx.rangeLabel || ctx.since || '',
        stats: ctx.stats || { filesChanged: 0, insertions: 0, deletions: 0 },
        commitCount: (ctx.commits || []).length,
        tickets: ctx.tickets || [],
        highlights: ctx.highlights || [],
        pitfalls: ctx.pitfalls || [],
        nextSteps: ctx.nextSteps || [],
        bundleDir: dir,
      });
    } catch {
      // Ignore malformed manifests
    }
  }
  return items;
}

export function listHistory({
  historyPath = DEFAULT_HISTORY_PATH,
  outputDir = '',
  limit = 20,
} = {}) {
  const byKey = new Map();

  if (historyPath && existsSync(historyPath)) {
    try {
      const lines = readFileSync(historyPath, 'utf8').split('\n').filter(Boolean);
      for (const line of lines) {
        try {
          const item = JSON.parse(line);
          const key = item.bundleDir ? `${item.type}:${resolve(item.bundleDir)}` : item.id || line;
          byKey.set(key, item);
        } catch {
          // Skip invalid line
        }
      }
    } catch {
      // Ignore unreadable history
    }
  }

  if (outputDir) {
    for (const b of readBundleEntries(outputDir)) {
      const key = `generate:${resolve(b.bundleDir)}`;
      if (!byKey.has(key)) byKey.set(key, b);
    }
  }

  return [...byKey.values()]
    .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))
    .slice(0, Math.max(1, Number(limit) || 20));
}

/**
 * Roll up previously recorded briefs within the last N days into a consolidated
 * monthly / quarterly executive report.
 */
export function rollupHistory({
  historyPath = DEFAULT_HISTORY_PATH,
  outputDir = '',
  days = 30,
  projectName = '',
  template = 'exec',
  ticketBaseUrl = '',
} = {}) {
  const cutoffMs = Date.now() - Math.max(1, Number(days) || 30) * 86_400_000;
  const all = listHistory({ historyPath, outputDir, limit: 200 });
  const matched = all.filter((item) => {
    const ts = Date.parse(item.timestamp || '');
    if (Number.isFinite(ts) && ts < cutoffMs) return false;
    if (projectName && !String(item.projectName || '').toLowerCase().includes(projectName.toLowerCase())) {
      return false;
    }
    return true;
  });

  const highlights = [];
  const pitfalls = [];
  const nextSteps = [];
  const tickets = new Set();
  const seenHighlight = new Set();
  const projects = new Set();
  let filesChanged = 0;
  let insertions = 0;
  let deletions = 0;
  let totalCommits = 0;

  for (const item of matched) {
    if (item.projectName) projects.add(item.projectName);
    filesChanged += item.stats?.filesChanged || 0;
    insertions += item.stats?.insertions || 0;
    deletions += item.stats?.deletions || 0;
    totalCommits += item.commitCount || 0;
    for (const t of item.tickets || []) tickets.add(t);
    for (const h of item.highlights || []) {
      const key = String(h).trim().toLowerCase();
      if (key && !seenHighlight.has(key)) {
        seenHighlight.add(key);
        highlights.push(h);
      }
    }
    for (const p of item.pitfalls || []) {
      if (pitfalls.length < 8 && !pitfalls.includes(p)) pitfalls.push(p);
    }
    for (const n of item.nextSteps || []) {
      if (nextSteps.length < 8 && !nextSteps.includes(n)) nextSteps.push(n);
    }
  }

  const label = projectName || (projects.size === 1 ? [...projects][0] : `Workspace Rollup (${projects.size || 1} project(s))`);
  const syntheticContext = {
    isGitRepo: true,
    projectName: label,
    branch: 'rollup',
    since: `${days} days ago`,
    rangeLabel: `Last ${days} days (${matched.length} brief(s))`,
    commits: Array.from({ length: totalCommits }, (_, idx) => ({
      sha: `r${idx}`,
      date: new Date().toISOString().slice(0, 10),
      author: 'history',
      subject: highlights[idx] || 'Recorded milestone',
    })),
    stats: { filesChanged, insertions, deletions },
    tickets: [...tickets],
    highlights: highlights.slice(0, 12),
    pitfalls,
    nextSteps,
    collectedAt: new Date().toISOString(),
  };

  const report = formatWorkReport(syntheticContext, {
    period: 'weekly',
    template,
    title: `【周期汇总报告 · 近 ${days} 天】${label}`,
    ticketBaseUrl,
  });

  return {
    days,
    entriesMerged: matched.length,
    projects: [...projects],
    totals: {
      briefs: matched.length,
      commits: totalCommits,
      filesChanged,
      insertions,
      deletions,
      tickets: tickets.size,
    },
    report,
  };
}

export function buildCiWorkflowYaml({
  channel = 'feishu',
  template = 'weekly',
  redactInternal = true,
  cron = '0 9 * * 5',
} = {}) {
  const redactFlag = redactInternal ? ' --redact-internal' : '';
  return `name: git-brief Weekly Engineering Report

on:
  schedule:
    # Default: Every Friday at 09:00 UTC (17:00 CST)
    - cron: '${cron}'
  workflow_dispatch:

jobs:
  weekly-brief:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - name: Generate and dispatch weekly engineering brief
        env:
          REPORT_ENDPOINT: \${{ secrets.GIT_BRIEF_WEBHOOK_URL }}
          REPORT_SECRET: \${{ secrets.GIT_BRIEF_WEBHOOK_SECRET }}
        run: |
          if [ -z "$REPORT_ENDPOINT" ]; then
            echo "GIT_BRIEF_WEBHOOK_URL not configured — running safe dry-run preview"
            npx -y github:Kirakila7/git-brief send-report --channel ${channel} --template ${template} --since this-week${redactFlag}
          else
            npx -y github:Kirakila7/git-brief send-report --channel ${channel} --template ${template} --since this-week${redactFlag} --endpoint "$REPORT_ENDPOINT" --secret "$REPORT_SECRET" --execute
          fi
`;
}

export function buildScheduleSnippet({
  channel = 'feishu',
  template = 'weekly',
  author = 'me',
  scanDir = '',
  cron = '0 17 * * 5',
  redactInternal = false,
} = {}) {
  const args = [
    'npx -y github:Kirakila7/git-brief send-report',
    `--channel ${channel}`,
    `--template ${template}`,
    author ? `--author ${author}` : '',
    scanDir ? `--scan-dir "${scanDir}"` : '',
    template === 'weekly' ? '--since this-week' : '--since today',
    redactInternal ? '--redact-internal' : '',
    '--execute',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    cronLine: `${cron} ${args} >> ~/.git-brief/cron.log 2>&1`,
    command: args,
  };
}

/**
 * Initialize `.git-brief.json` (or global config) with validated workplace defaults
 * and optional GitHub Actions weekly automation workflow.
 */
export function initWorkspace({
  repoPath = process.cwd(),
  global = false,
  configPath,
  channel = 'feishu',
  template = 'daily',
  author = 'me',
  ticketBaseUrl = '',
  redactInternal = false,
  watchDirs = '',
  withCi = false,
} = {}) {
  const gitCtx = collectGitContext({ repoPath, since: '7 days ago' });
  const patch = {
    defaultReportChannel: channel,
    defaultTemplate: template,
    defaultAuthor: author,
    ticketBaseUrl,
    redactInternal: Boolean(redactInternal),
    ...(watchDirs ? { watchDirs } : {}),
  };
  const check = validateConfigPatch(patch);
  if (!check.valid) throw new Error(check.errors.join('; '));

  const saved = saveConfig(check.normalized, {
    local: !global,
    repoPath,
    configPath,
    validate: false,
  });

  let ciWorkflowPath = '';
  if (withCi) {
    ciWorkflowPath = join(resolve(repoPath), '.github', 'workflows', 'git-brief-weekly.yml');
    mkdirSync(dirname(ciWorkflowPath), { recursive: true });
    writeFileSync(
      ciWorkflowPath,
      buildCiWorkflowYaml({ channel, template: template === 'standup' ? 'weekly' : template, redactInternal }),
      'utf8'
    );
  }

  return {
    ok: true,
    configPath: saved.configPath,
    local: !global,
    detectedRepo: gitCtx.isGitRepo ? gitCtx.projectName : '',
    detectedBranch: gitCtx.branch,
    config: saved.config,
    ...(ciWorkflowPath ? { ciWorkflowPath } : {}),
    schedule: buildScheduleSnippet({ channel, template, author, redactInternal }),
  };
}
