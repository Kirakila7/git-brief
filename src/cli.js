#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectAgentActivity } from './agent-activity.js';
import {
  collectGitContext,
  collectMultiRepoContext,
  discoverGitRepos,
  normalizePathList,
} from './git-context.js';
import { formatExecutiveBrief } from './brief-formatter.js';
import { publishToGitHub, writeBriefBundle } from './workbench.js';
import { publishGlobalPlatform, SUPPORTED_GLOBAL_PLATFORMS } from './global-publisher.js';
import {
  formatWorkReport,
  resolveWorkplacePreset,
  sendWorkReport,
  SUPPORTED_REPORT_CHANNELS,
  SUPPORTED_REPORT_LANGUAGES,
  SUPPORTED_REPORT_TEMPLATES,
  WORKPLACE_PRESETS,
} from './work-report.js';
import {
  collectFeedbackFromSources,
  createGitHubIssuesFromDrafts,
  loadNextDevlogSeeds,
  registerPublishedPost,
  reviewAndClassifyFeedback,
  writeFeedbackBundle,
} from './feedback-loop.js';
import {
  getAiKeyStatus,
  mergeAiSummary,
  summarizeWithAI,
  SUPPORTED_AI_PROVIDERS,
} from './ai-summarizer.js';
import {
  CONFIG_KEYS,
  deleteProfile,
  inspectConfig,
  listProfiles,
  loadConfig,
  resetConfig,
  saveConfig,
  saveProfile,
  useProfile,
  validateConfigPatch,
} from './config.js';
import {
  DEFAULT_HISTORY_PATH,
  initWorkspace,
  listHistory,
  recordHistoryEntry,
  rollupHistory,
} from './workspace.js';
import { startWorkplaceServer } from './app-server.js';

const PACKAGE_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const VALUE_FLAGS = new Map([
  ['--repo', 'repoPath'],
  ['--name', 'projectName'],
  ['--title', 'title'],
  ['--since', 'since'],
  ['--until', 'until'],
  ['--range', 'rangePreset'],
  ['--out', 'outputDir'],
  ['--mode', 'mode'],
  ['--tag', 'tag'],
  ['--gh-repo', 'ghRepo'],
  ['--platform', 'platform'],
  ['--bundle', 'bundleDir'],
  ['--channel', 'channel'],
  ['--endpoint', 'endpoint'],
  ['--token', 'token'],
  ['--secret', 'secret'],
  ['--group-id', 'groupId'],
  ['--user-id', 'userId'],
  ['--period', 'period'],
  ['--ai-provider', 'aiProvider'],
  ['--ai-model', 'aiModel'],
  ['--ai-endpoint', 'aiEndpoint'],
  ['--ai-api-key', 'aiApiKey'],
  ['--max-depth', 'maxDepth'],
  ['--handle', 'handle'],
  ['--app-password', 'appPassword'],
  ['--from-feedback', 'fromFeedback'],
  ['--register-url', 'registerUrl'],
  ['--author', 'author'],
  ['--template', 'template'],
  ['--lang', 'lang'],
  ['--preset', 'preset'],
  ['--ticket-base-url', 'ticketBaseUrl'],
  ['--profile', 'profile'],
  ['--port', 'port'],
  ['--host', 'host'],
  ['--days', 'days'],
  ['--limit', 'limit'],
  ['--watch-dirs', 'watchDirs'],
  ['--agent-sources', 'agentSources'],
]);

const ARRAY_FLAGS = new Map([
  ['--highlight', 'highlights'],
  ['--pitfall', 'pitfalls'],
  ['--next', 'nextSteps'],
  ['--scan-dir', 'scanDirs'],
  ['--repos', 'repos'],
  ['--url', 'urls'],
  ['--import', 'importFiles'],
]);

const BOOLEAN_FLAGS = new Map([
  ['--ai', 'ai'],
  ['--all-watched', 'allWatched'],
  ['--published', 'published'],
  ['--create-issues', 'createIssues'],
  ['--redact-internal', 'redactInternal'],
  ['--include-agents', 'includeAgents'],
  ['--plain-webhook', 'plainWebhook'],
  ['--with-ci', 'withCi'],
  ['--global', 'global'],
  ['--execute', 'execute'],
  ['--open', 'open'],
  ['--local', 'local'],
  ['--json', 'json'],
  ['--help', 'help'],
  ['-h', 'help'],
  ['--version', 'version'],
  ['-v', 'version'],
]);

export class CliError extends Error {
  constructor(message, hint = '') {
    super(message);
    this.name = 'CliError';
    this.hint = hint;
  }
}

function getPackageVersion() {
  try {
    return JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')).version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function getEffectiveHistoryPath() {
  return process.env.GIT_BRIEF_HISTORY_PATH || DEFAULT_HISTORY_PATH;
}

export function parseArgs(argv) {
  let command = 'generate';
  let rest = argv;
  if (argv.length > 0) {
    const first = argv[0];
    if (first === '--help' || first === '-h' || first === 'help') {
      command = 'help';
      rest = argv.slice(1);
    } else if (first === '--version' || first === '-v' || first === 'version') {
      command = 'version';
      rest = argv.slice(1);
    } else if (!first.startsWith('-')) {
      command = first;
      rest = argv.slice(1);
    }
  }

  const opts = {
    highlights: [],
    pitfalls: [],
    nextSteps: [],
    scanDirs: [],
    repos: [],
    urls: [],
    importFiles: [],
    positionals: [],
    unknownFlags: [],
  };

  for (let i = 0; i < rest.length; i += 1) {
    const raw = rest[i];
    let token = raw;
    let inlineVal;
    let hasInline = false;
    if (raw.startsWith('--') && raw.includes('=')) {
      const eq = raw.indexOf('=');
      token = raw.slice(0, eq);
      inlineVal = raw.slice(eq + 1);
      hasInline = true;
    }

    if (BOOLEAN_FLAGS.has(token)) {
      const key = BOOLEAN_FLAGS.get(token);
      if (key === 'execute') opts.dryRun = false;
      else opts[key] = true;
      continue;
    }

    if (VALUE_FLAGS.has(token) || ARRAY_FLAGS.has(token)) {
      let val;
      if (hasInline) {
        val = inlineVal;
      } else {
        const next = rest[i + 1];
        if (next === undefined || next.startsWith('--')) {
          throw new CliError(`Missing value for flag ${token}`, `Pass a value after ${token}`);
        }
        val = next;
        i += 1;
      }
      if (ARRAY_FLAGS.has(token)) opts[ARRAY_FLAGS.get(token)].push(val);
      else opts[VALUE_FLAGS.get(token)] = val;
      continue;
    }

    if (raw.startsWith('-')) opts.unknownFlags.push(token);
    else opts.positionals.push(raw);
  }

  return { command, opts };
}

export function findLatestBundle(outputDir = 'out') {
  const absOut = resolve(outputDir);
  if (!existsSync(absOut)) return null;
  const entries = readdirSync(absOut, { withFileTypes: true });
  const candidates = [];
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const dir = join(absOut, e.name);
    const manifest = join(dir, 'bundle.json');
    if (existsSync(manifest)) {
      candidates.push({ dir, name: e.name, mtimeMs: statSync(manifest).mtimeMs });
    }
  }
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs || b.name.localeCompare(a.name));
  return candidates[0]?.dir || null;
}

function openInBrowser(target) {
  if (process.env.GIT_BRIEF_NO_OPEN === '1') return { ok: true, skipped: true };
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', target] : [target];
  try {
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    if (typeof child.unref === 'function') child.unref();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

function getHelpText() {
  return `git-brief CLI (v${getPackageVersion()})
Product-grade zero-dependency workplace engineering brief studio, multi-repo analytics, 6-channel signed webhooks & open-source feedback triage loop.

Usage:
  git-brief serve|app [--port 3845] [--host 127.0.0.1] [--profile <name>] [--open]
  git-brief init [--channel feishu] [--template daily] [--author me] [--ticket-base-url <url>] [--redact-internal] [--with-ci] [--global] [--json]
  git-brief [generate] [--repo <path>] [--profile <name>] [--author me|<name>] [--template daily|weekly|standup|exec|release|perf] [--range today|this-week|last-week|this-month|this-quarter|last-tag] [--since <date>] [--until <date>] [--ticket-base-url <url>] [--redact-internal] [--scan-dir <path>] [--all-watched] [--from-feedback <dir>] [--ai] [--open] [--json]
  git-brief send-report [--channel feishu|dingtalk|wecom|slack|discord|qq_onebot] [--template daily|weekly|standup|exec|release|perf] [--secret <hmac>] [--author me|<name>] [--range <preset>] [--since <date>] [--until <date>] [--ticket-base-url <url>] [--redact-internal] [--plain-webhook] [--profile <name>] [--scan-dir <path>] [--all-watched] [--ai] [--execute]
  git-brief history [list|rollup] [--days 30] [--limit 20] [--template exec|perf|weekly] [--json]
  git-brief feedback [--gh-repo <owner/repo>] [--url <reddit|devto|bluesky>] [--import <file>] [--register-url <url>] [--since <window>] [--channel <ch>] [--create-issues] [--execute]
  git-brief publish-github [--mode devlog_file|release] [--tag <tag>] [--gh-repo <owner/repo>] [--execute]
  git-brief publish-global --platform devto|bluesky|x|reddit|linkedin [--bundle <dir>] [--published] [--execute]
  git-brief config show|set|reset|profile [list|set|use|delete] [--local] [--json]
  git-brief doctor [--repo <path>] [--profile <name>] [--json]

Examples:
  git-brief serve --open
  git-brief init --channel feishu --author me --redact-internal --with-ci
  git-brief send-report --author me --template standup --range today --channel feishu
  git-brief generate --template perf --range this-quarter --author me --open
  git-brief generate --template release --range last-tag --open
  git-brief history rollup --days 30 --template exec
`;
}

function applyPresetToOpts(opts) {
  if (!opts.preset) return opts;
  const preset = resolveWorkplacePreset(opts.preset);
  if (!preset) {
    throw new CliError(
      `Unsupported preset "${opts.preset}". Valid presets: ${WORKPLACE_PRESETS.map((p) => p.id).join(', ')}`
    );
  }
  return {
    ...opts,
    template: opts.template || preset.template,
    rangePreset: opts.rangePreset || preset.rangePreset,
    since: opts.since || preset.since,
    author: opts.author !== undefined ? opts.author : preset.author,
    redactInternal: Boolean(opts.redactInternal || preset.redactInternal),
  };
}

function collectCliContext(opts, savedCfg, { repoPath, since }) {
  const author = opts.author !== undefined ? opts.author : savedCfg.defaultAuthor || '';
  const redactInternal = Boolean(opts.redactInternal || savedCfg.redactInternal);
  const includeAgents = Boolean(opts.includeAgents || savedCfg.includeAgents);
  const agentSources = opts.agentSources || savedCfg.agentSources || 'antigravity,dsh,claude,codex';
  const until = opts.until || '';
  const rangePreset = opts.rangePreset || '';
  const scanDirs = [
    ...normalizePathList(opts.scanDirs),
    ...(opts.allWatched ? normalizePathList(savedCfg.watchDirs) : []),
  ];
  const explicitRepos = [
    ...normalizePathList(opts.repos),
    ...(opts.allWatched ? normalizePathList(savedCfg.watchRepos) : []),
  ];
  const baseContext =
    scanDirs.length > 0 || explicitRepos.length > 0 || opts.allWatched
      ? collectMultiRepoContext({
          scanDirs,
          repos: explicitRepos,
          maxDepth: opts.maxDepth ? Number(opts.maxDepth) : 2,
          since,
          until,
          rangePreset,
          author,
          redactInternal,
          projectName: opts.projectName,
          highlights: opts.highlights,
          pitfalls: opts.pitfalls,
          nextSteps: opts.nextSteps,
        })
      : collectGitContext({
          repoPath,
          projectName: opts.projectName,
          since,
          until,
          rangePreset,
          author,
          redactInternal,
          highlights: opts.highlights,
          pitfalls: opts.pitfalls,
          nextSteps: opts.nextSteps,
        });

  if (includeAgents) {
    return {
      ...baseContext,
      agentActivity: collectAgentActivity({
        sources: agentSources,
        since,
        until,
        rangePreset,
        redactInternal,
      }),
    };
  }
  return baseContext;
}

async function maybeEnrichWithAI({ opts, savedCfg, context, repoPath, since }) {
  if (!opts.ai) return { context, title: opts.title, aiSummary: null };
  const provider = opts.aiProvider || savedCfg.aiProvider || 'auto';
  if (!SUPPORTED_AI_PROVIDERS.includes(String(provider).toLowerCase())) {
    throw new CliError(`Unsupported AI provider "${provider}".`);
  }
  const aiSummary = await summarizeWithAI({
    context,
    repoPath,
    since,
    provider,
    model: opts.aiModel || savedCfg.aiModel || undefined,
    endpoint: opts.aiEndpoint || savedCfg.aiEndpoint || undefined,
    apiKey: opts.aiApiKey || savedCfg.aiApiKey || undefined,
  });
  if (aiSummary.ok && aiSummary.summary) {
    const merged = mergeAiSummary(
      { title: opts.title, highlights: context.highlights, pitfalls: context.pitfalls, nextSteps: context.nextSteps },
      aiSummary.summary
    );
    return {
      context: { ...context, highlights: merged.highlights, pitfalls: merged.pitfalls, nextSteps: merged.nextSteps },
      title: merged.title || opts.title,
      aiSummary,
    };
  }
  return { context, title: opts.title, aiSummary };
}

async function runDoctor(opts, savedCfg) {
  const repoPath = opts.repoPath || process.cwd();
  const checks = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  checks.push({ id: 'node', label: 'Node.js >= 20', status: nodeMajor >= 20 ? 'ok' : 'error', detail: `v${process.versions.node}` });

  const gitCtx = collectGitContext({ repoPath, since: '7 days ago' });
  checks.push({
    id: 'git',
    label: 'Git repository',
    status: gitCtx.isGitRepo ? 'ok' : 'warn',
    detail: gitCtx.isGitRepo
      ? `branch "${gitCtx.branch}" · ${gitCtx.commits.length} commits (+${gitCtx.stats.insertions}/-${gitCtx.stats.deletions})${gitCtx.lastTag ? ` · last tag ${gitCtx.lastTag}` : ''}`
      : 'not a git repository',
  });

  const inspected = inspectConfig({ repoPath, profile: opts.profile || '' });
  const watchedDirs = normalizePathList(savedCfg.watchDirs);
  const watchedRepos = normalizePathList(savedCfg.watchRepos);
  const discovered = watchedDirs.length || watchedRepos.length ? discoverGitRepos({ scanDirs: watchedDirs, repos: watchedRepos }) : [];
  checks.push({
    id: 'config',
    label: 'Configuration & Profiles',
    status: 'ok',
    detail: `out=${savedCfg.outputDir || 'out'}, channel=${savedCfg.defaultReportChannel || 'feishu'}, template=${savedCfg.defaultTemplate || 'daily'}, profile=${inspected.activeProfile || '(default)'}, watched=${discovered.length}`,
  });

  const ai = getAiKeyStatus({ provider: savedCfg.aiProvider || 'auto', model: savedCfg.aiModel || undefined, endpoint: savedCfg.aiEndpoint || undefined, apiKey: savedCfg.aiApiKey || undefined });
  checks.push({
    id: 'ai',
    label: 'AI summarizer (optional)',
    status: ai.configured ? 'ok' : 'warn',
    detail: ai.configured ? `ready (${ai.provider}/${ai.model})` : 'no API key (optional; Agent Skills run at 0 extra API cost)',
  });

  let ghOk = false;
  try {
    execFileSync(savedCfg.ghBin || 'gh', ['--version'], { stdio: 'ignore' });
    ghOk = true;
  } catch {}
  checks.push({ id: 'gh', label: 'GitHub CLI (optional)', status: ghOk ? 'ok' : 'warn', detail: ghOk ? 'installed' : 'not installed' });

  const result = { ok: !checks.some((c) => c.status === 'error'), repoPath: resolve(repoPath), checks, sources: inspected.sources };
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(`git-brief doctor (v${getPackageVersion()})`);
  for (const c of checks) {
    console.log(` ${c.status === 'ok' ? '✅' : c.status === 'warn' ? '⚠️ ' : '❌'} ${c.label}: ${c.detail}`);
  }
}

function handleConfig(opts) {
  const repoPath = opts.repoPath || process.cwd();
  const [sub = 'show', arg1, arg2, ...rest] = opts.positionals;

  if (sub === 'show') {
    const info = inspectConfig({ repoPath, profile: opts.profile || '' });
    console.log(JSON.stringify({ config: info.maskedConfig, activeProfile: info.activeProfile, profiles: info.profiles, sources: info.sources }, null, 2));
    return;
  }
  if (sub === 'set') {
    const key = arg1;
    const val = [arg2, ...rest].filter((v) => v !== undefined).join(' ');
    if (!key) throw new CliError('Missing config key.', `Valid keys: ${CONFIG_KEYS.join(', ')}`);
    const check = validateConfigPatch({ [key]: val });
    if (!check.valid) throw new CliError(check.errors.join('; '));
    const saved = saveConfig(check.normalized, { local: Boolean(opts.local), repoPath });
    console.log(JSON.stringify({ ok: true, configPath: saved.configPath, key, value: check.normalized[key] }, null, 2));
    return;
  }
  if (sub === 'reset') {
    const res = resetConfig({ local: Boolean(opts.local), repoPath });
    console.log(JSON.stringify({ ok: true, ...res }, null, 2));
    return;
  }
  if (sub === 'profile') {
    const action = arg1 || 'list';
    if (action === 'list') {
      console.log(JSON.stringify(listProfiles(), null, 2));
      return;
    }
    if (action === 'set') {
      const profileName = arg2;
      const [key, ...valParts] = rest;
      if (!profileName || !key) {
        throw new CliError('Usage: git-brief config profile set <name> <key> <value>');
      }
      const res = saveProfile(profileName, { [key]: valParts.join(' ') });
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      return;
    }
    if (action === 'use') {
      const res = useProfile(arg2 || '');
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      return;
    }
    if (action === 'delete') {
      if (!arg2) throw new CliError('Usage: git-brief config profile delete <name>');
      const res = deleteProfile(arg2);
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      return;
    }
    throw new CliError(`Unknown profile action "${action}". Use: list | set | use | delete`);
  }
  throw new CliError(`Unknown config subcommand "${sub}". Use: show | set | reset | profile`);
}

export async function main(argv = process.argv.slice(2)) {
  const { command, opts } = parseArgs(argv);
  if (command === 'help' || opts.help) {
    console.log(getHelpText());
    return;
  }
  if (command === 'version' || opts.version) {
    console.log(getPackageVersion());
    return;
  }
  if (opts.unknownFlags.length > 0) {
    throw new CliError(
      `Unknown flag(s): ${opts.unknownFlags.join(', ')}`,
      'Run `git-brief --help` to see all supported flags.'
    );
  }

  const repoPath = opts.repoPath || process.cwd();
  const savedCfg = loadConfig({ repoPath, profile: opts.profile || '' });

  if (command === 'doctor') {
    await runDoctor(opts, savedCfg);
    return;
  }
  if (command === 'config') {
    handleConfig(opts);
    return;
  }

  if (command === 'init') {
    const res = initWorkspace({
      repoPath,
      global: Boolean(opts.global),
      channel: opts.channel || savedCfg.defaultReportChannel || 'feishu',
      template: opts.template || savedCfg.defaultTemplate || 'daily',
      author: opts.author !== undefined ? opts.author : 'me',
      ticketBaseUrl: opts.ticketBaseUrl || '',
      redactInternal: Boolean(opts.redactInternal),
      watchDirs: opts.watchDirs || '',
      withCi: Boolean(opts.withCi),
    });
    if (opts.json) {
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    console.log(`✅ Initialized git-brief workspace config: ${res.configPath}`);
    if (res.ciWorkflowPath) console.log(`   CI Workflow : ${res.ciWorkflowPath}`);
    console.log(`   Cron Snippet: ${res.schedule.cronLine}`);
    console.log(`   Next Step   : Run \`git-brief serve --open\` or \`git-brief generate --open\``);
    return;
  }

  if (command === 'serve' || command === 'app') {
    const port = opts.port !== undefined ? Number(opts.port) : 3845;
    const host = opts.host || '127.0.0.1';
    const started = await startWorkplaceServer({
      host,
      port,
      repoPath,
      profile: opts.profile || '',
      outputDir: opts.outputDir || savedCfg.outputDir || 'out',
      historyPath: getEffectiveHistoryPath(),
    });
    console.log(`🚀 git-brief Workplace Studio running at ${started.url}`);
    console.log(`   Repo    : ${resolve(repoPath)}`);
    console.log(`   Security: localhost-only (${started.host}) · secrets masked · live send requires confirmation`);
    console.log(`   Press Ctrl+C to stop.`);
    if (opts.open) openInBrowser(started.url);
    return started;
  }

  if (command === 'history') {
    const [sub = 'list'] = opts.positionals;
    const historyPath = getEffectiveHistoryPath();
    const outputDir = opts.outputDir || savedCfg.outputDir || 'out';

    if (sub === 'rollup') {
      const days = opts.days ? Number(opts.days) : 30;
      const template = opts.template || 'exec';
      const rolled = rollupHistory({
        historyPath,
        outputDir,
        days,
        projectName: opts.projectName || '',
        template,
        ticketBaseUrl: opts.ticketBaseUrl || savedCfg.ticketBaseUrl || '',
      });
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, ...rolled }, null, 2));
        return;
      }
      console.log(rolled.report.markdown);
      return;
    }

    const limit = opts.limit ? Number(opts.limit) : 20;
    const items = listHistory({ historyPath, outputDir, limit });
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, count: items.length, items }, null, 2));
      return;
    }
    if (items.length === 0) {
      console.log('No brief history found yet. Run `git-brief generate` first.');
      return;
    }
    for (const item of items) {
      console.log(
        `${(item.timestamp || '').slice(0, 19).replace('T', ' ')}  [${item.template || 'daily'}]  ${item.projectName || 'workspace'}  (${item.commitCount || 0} commits, +${item.stats?.insertions || 0}/-${item.stats?.deletions || 0})`
      );
    }
    return;
  }

  if (command === 'send-report') {
    const effOpts = applyPresetToOpts(opts);
    const lang = String(effOpts.lang || savedCfg.defaultLang || 'zh').toLowerCase();
    if (!SUPPORTED_REPORT_LANGUAGES.includes(lang)) {
      throw new CliError(`Unsupported language "${lang}". Valid: ${SUPPORTED_REPORT_LANGUAGES.join(', ')}`);
    }
    const period = effOpts.period === 'weekly' ? 'weekly' : 'daily';
    const template = effOpts.template || (effOpts.period === 'weekly' ? 'weekly' : savedCfg.defaultTemplate || 'daily');
    if (!SUPPORTED_REPORT_TEMPLATES.includes(template)) {
      throw new CliError(`Unsupported template "${template}". Valid: ${SUPPORTED_REPORT_TEMPLATES.join(', ')}`);
    }
    const channel = effOpts.channel || savedCfg.defaultReportChannel || 'feishu';
    if (!SUPPORTED_REPORT_CHANNELS.includes(channel)) {
      throw new CliError(`Unsupported channel "${channel}". Valid: ${SUPPORTED_REPORT_CHANNELS.join(', ')}`);
    }
    const since =
      effOpts.since ||
      (template === 'perf'
        ? 'this-quarter'
        : template === 'release'
          ? 'last-tag'
          : period === 'weekly' || template === 'weekly'
            ? '7 days ago'
            : '24 hours ago');
    const rawContext = collectCliContext(effOpts, savedCfg, { repoPath, since });
    const { context, title, aiSummary } = await maybeEnrichWithAI({ opts: effOpts, savedCfg, context: rawContext, repoPath, since });
    const ticketBaseUrl = effOpts.ticketBaseUrl || savedCfg.ticketBaseUrl || '';
    const report = formatWorkReport(context, { period, template, title, ticketBaseUrl, lang });
    const result = await sendWorkReport({
      channel,
      endpoint: opts.endpoint || savedCfg.reportEndpoint || undefined,
      token: opts.token || savedCfg.reportToken || undefined,
      secret: opts.secret || savedCfg.reportSecret || undefined,
      groupId: opts.groupId || savedCfg.qqGroupId || undefined,
      userId: opts.userId || savedCfg.qqUserId || undefined,
      report,
      plainWebhook: Boolean(opts.plainWebhook),
      dryRun: opts.dryRun !== false,
    });
    if (opts.dryRun === false && result.ok) {
      recordHistoryEntry(
        {
          type: 'dispatch',
          projectName: context.projectName,
          branch: context.branch,
          template,
          channel,
          authorFilter: context.authorFilter,
          rangeLabel: context.rangeLabel,
          stats: context.stats,
          commitCount: (context.commits || []).length,
          tickets: context.tickets,
          highlights: context.highlights,
          dryRun: false,
        },
        { historyPath: getEffectiveHistoryPath() }
      );
    }
    console.log(
      JSON.stringify(
        {
          ...result,
          template,
          authorFilter: context.authorFilter || '',
          tickets: context.tickets || [],
          ...(aiSummary ? { aiSummary } : {}),
        },
        null,
        2
      )
    );
    return;
  }

  if (command === 'feedback' || command === 'collect-feedback' || command === 'triage-feedback') {
    const since = opts.since || '7 days ago';
    if (opts.registerUrl) {
      const reg = registerPublishedPost(
        { url: opts.registerUrl, platform: opts.platform || undefined, title: opts.title || '', repo: opts.ghRepo || '' },
        { repoPath }
      );
      if (opts.json && !opts.importFiles.length && !opts.urls.length && !opts.ghRepo) {
        console.log(JSON.stringify({ ok: true, registered: reg }, null, 2));
        return;
      }
    }
    const gitCtx = collectGitContext({ repoPath, projectName: opts.projectName, since });
    const inferredRepo = opts.ghRepo || (gitCtx.projectName?.includes('/') ? gitCtx.projectName : '');
    const collected = await collectFeedbackFromSources({
      githubRepo: opts.importFiles.length > 0 && !opts.ghRepo && opts.urls.length === 0 ? '' : inferredRepo,
      urls: opts.urls,
      importFiles: opts.importFiles,
      repoPath,
      useRegistry: opts.importFiles.length === 0 || Boolean(opts.ghRepo || opts.urls.length > 0),
      since,
    });
    const triage = reviewAndClassifyFeedback(collected.items);
    const outDir = opts.outputDir || join(savedCfg.outputDir || 'out', 'feedback');
    const written = writeFeedbackBundle(triage, {
      projectName: gitCtx.projectName,
      repo: inferredRepo,
      outputDir: outDir,
    });

    let dispatchResult = null;
    if (opts.channel) {
      if (!SUPPORTED_REPORT_CHANNELS.includes(opts.channel)) {
        throw new CliError(`Unsupported channel "${opts.channel}".`);
      }
      dispatchResult = await sendWorkReport({
        channel: opts.channel,
        endpoint: opts.endpoint || savedCfg.reportEndpoint || undefined,
        token: opts.token || savedCfg.reportToken || undefined,
        secret: opts.secret || savedCfg.reportSecret || undefined,
        groupId: opts.groupId || savedCfg.qqGroupId || undefined,
        userId: opts.userId || savedCfg.qqUserId || undefined,
        report: written.report,
        dryRun: opts.dryRun !== false,
      });
    }

    let issueResult = null;
    if (opts.createIssues) {
      issueResult = createGitHubIssuesFromDrafts(written.issueDrafts, {
        repo: inferredRepo,
        repoPath,
        ghBin: savedCfg.ghBin || 'gh',
        dryRun: opts.dryRun !== false,
      });
    }

    const payload = {
      ok: true,
      projectName: gitCtx.projectName,
      since,
      checkedSources: collected.checkedSources,
      sourceErrors: collected.sourceErrors,
      totals: triage.totals,
      bySource: triage.bySource,
      sentimentCounts: triage.sentimentCounts,
      nextDevlogSeeds: triage.nextDevlogSeeds,
      bundleDir: written.bundleDir,
      files: written.files,
      ...(dispatchResult ? { reportDispatch: dispatchResult } : {}),
      ...(issueResult ? { githubIssues: issueResult } : {}),
    };
    if (opts.json) {
      console.log(JSON.stringify(payload, null, 2));
      return;
    }
    console.log(`✅ Feedback triage report generated: ${written.bundleDir}`);
    console.log(`   Totals    : raw=${triage.totals.raw} · unique=${triage.totals.unique} · actionable=${triage.totals.actionable} · blocked=${triage.totals.rejected + triage.totals.flagged}`);
    console.log(`   Report MD : ${written.files.reportMd}`);
    console.log(`   KPI Card  : ${written.files.cardSvg}`);
    console.log(`   GH Drafts : ${written.files.issueDrafts} (${written.issueDrafts.length})`);
    return;
  }

  if (command === 'publish-global') {
    const platform = String(opts.platform || '').trim().toLowerCase();
    if (!SUPPORTED_GLOBAL_PLATFORMS.includes(platform)) {
      throw new CliError(`Unsupported global platform "${opts.platform}". Valid: ${SUPPORTED_GLOBAL_PLATFORMS.join(', ')}`);
    }
    const outputDir = opts.outputDir || savedCfg.outputDir || 'out';
    const bundleDir = opts.bundleDir || findLatestBundle(outputDir);
    if (!bundleDir) throw new CliError(`No bundle found in "${resolve(outputDir)}". Run \`git-brief generate\` first.`);
    const result = await publishGlobalPlatform({
      platform,
      bundleDir,
      apiKey: opts.apiKey || savedCfg.devtoApiKey || undefined,
      handle: opts.handle || savedCfg.blueskyHandle || undefined,
      appPassword: opts.appPassword || savedCfg.blueskyAppPassword || undefined,
      published: Boolean(opts.published),
      dryRun: opts.dryRun !== false,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (command === 'generate' || command === 'publish-github') {
    const effOpts = applyPresetToOpts(opts);
    const lang = String(effOpts.lang || savedCfg.defaultLang || 'zh').toLowerCase();
    if (!SUPPORTED_REPORT_LANGUAGES.includes(lang)) {
      throw new CliError(`Unsupported language "${lang}". Valid: ${SUPPORTED_REPORT_LANGUAGES.join(', ')}`);
    }
    if (effOpts.fromFeedback) {
      const seeds = loadNextDevlogSeeds(effOpts.fromFeedback);
      if (seeds.length > 0) effOpts.nextSteps = [...effOpts.nextSteps, ...seeds];
    }
    const template = effOpts.template || savedCfg.defaultTemplate || 'daily';
    if (!SUPPORTED_REPORT_TEMPLATES.includes(template)) {
      throw new CliError(`Unsupported template "${template}". Valid: ${SUPPORTED_REPORT_TEMPLATES.join(', ')}`);
    }
    const since =
      effOpts.since ||
      (template === 'perf'
        ? 'this-quarter'
        : template === 'release'
          ? 'last-tag'
          : template === 'weekly'
            ? '7 days ago'
            : '24 hours ago');
    const rawContext = collectCliContext(effOpts, savedCfg, { repoPath, since });
    const { context, title, aiSummary } = await maybeEnrichWithAI({ opts: effOpts, savedCfg, context: rawContext, repoPath, since });
    const brief = formatExecutiveBrief(context, { title });

    if (command === 'generate') {
      const outputDir = effOpts.outputDir || savedCfg.outputDir || 'out';
      const ticketBaseUrl = effOpts.ticketBaseUrl || savedCfg.ticketBaseUrl || '';
      const { bundleDir, files } = writeBriefBundle(context, brief, { outputDir, template, ticketBaseUrl, lang });
      recordHistoryEntry(
        {
          type: 'generate',
          projectName: context.projectName,
          branch: context.branch,
          template,
          authorFilter: context.authorFilter,
          rangeLabel: context.rangeLabel,
          stats: context.stats,
          commitCount: (context.commits || []).length,
          tickets: context.tickets,
          highlights: context.highlights,
          pitfalls: context.pitfalls,
          nextSteps: context.nextSteps,
          bundleDir,
        },
        { historyPath: getEffectiveHistoryPath() }
      );
      const opened = opts.open ? openInBrowser(files.preview).ok : false;
      if (opts.json) {
        console.log(
          JSON.stringify(
            {
              ok: true,
              bundleDir,
              files,
              meta: brief.meta,
              analytics: context.analytics,
              opened,
              ...(aiSummary ? { aiSummary } : {}),
            },
            null,
            2
          )
        );
        return;
      }
      console.log(`✅ Executive brief generated: ${bundleDir}`);
      console.log(`   Preview   : ${files.preview}${opened ? ' (opened)' : ''}`);
      console.log(`   Work MD   : ${files.workDailyMd}`);
      console.log(`   CSV Export: ${files.commitsCsv}`);
      console.log(`   KPI Deck  : ${files.slides.length} slides (1080×1440) + 16:9 card`);
      return;
    }

    const mode = opts.mode || 'devlog_file';
    const result = publishToGitHub({
      mode,
      repoPath,
      repo: opts.ghRepo || undefined,
      tag: opts.tag || undefined,
      title: brief.meta.title,
      body: brief.platforms.github.content,
      dryRun: opts.dryRun !== false,
      ghBin: savedCfg.ghBin || 'gh',
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new CliError(`Unknown command "${command}".`, 'Run `git-brief --help` to see available commands.');
}

const isMain = (() => {
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error(`Error: ${err.message}`);
    if (err.hint) console.error(`Hint: ${err.hint}`);
    process.exitCode = 1;
  });
}
