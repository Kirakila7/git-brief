#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  sendWorkReport,
  SUPPORTED_REPORT_CHANNELS,
  SUPPORTED_REPORT_TEMPLATES,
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
  inspectConfig,
  loadConfig,
  resetConfig,
  saveConfig,
  validateConfigPatch,
} from './config.js';

const PACKAGE_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const VALUE_FLAGS = new Map([
  ['--repo', 'repoPath'],
  ['--name', 'projectName'],
  ['--title', 'title'],
  ['--since', 'since'],
  ['--out', 'outputDir'],
  ['--mode', 'mode'],
  ['--tag', 'tag'],
  ['--gh-repo', 'ghRepo'],
  ['--platform', 'platform'],
  ['--bundle', 'bundleDir'],
  ['--channel', 'channel'],
  ['--endpoint', 'endpoint'],
  ['--token', 'token'],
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
  ['--ticket-base-url', 'ticketBaseUrl'],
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
  ['--plain-webhook', 'plainWebhook'],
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

function openInBrowser(filePath) {
  if (process.env.GIT_BRIEF_NO_OPEN === '1') return { ok: true, skipped: true };
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', filePath] : [filePath];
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
Minimalist zero-dependency engineering work briefs, KPI visual cards, 6-channel team reports & open-source feedback triage loop.

Usage:
  git-brief [generate] [--repo <path>] [--author me|<name>] [--template daily|weekly|standup|exec] [--ticket-base-url <url>] [--redact-internal] [--scan-dir <path>] [--all-watched] [--since <window>] [--from-feedback <dir>] [--ai] [--open] [--json]
  git-brief send-report [--channel feishu|dingtalk|wecom|slack|discord|qq_onebot] [--period daily|weekly] [--template daily|weekly|standup|exec] [--author me|<name>] [--ticket-base-url <url>] [--redact-internal] [--plain-webhook] [--scan-dir <path>] [--all-watched] [--ai] [--execute]
  git-brief feedback [--gh-repo <owner/repo>] [--url <reddit|devto|bluesky>] [--import <file>] [--register-url <url>] [--since <window>] [--channel <ch>] [--create-issues] [--execute]
  git-brief publish-github [--mode devlog_file|release] [--tag <tag>] [--gh-repo <owner/repo>] [--execute]
  git-brief publish-global --platform devto|bluesky|x|reddit|linkedin [--bundle <dir>] [--published] [--execute]
  git-brief config show|set|reset [--local] [--json]
  git-brief doctor [--repo <path>] [--json]

Examples:
  git-brief generate --author me --open
  git-brief send-report --author me --template standup --channel feishu
  git-brief send-report --template exec --period weekly --ticket-base-url https://jira.company.com/browse/ --channel slack
  git-brief feedback --gh-repo owner/repo --channel slack --create-issues
  git-brief generate --from-feedback out/feedback/<dir> --open
`;
}

function collectCliContext(opts, savedCfg, { repoPath, since }) {
  const author = opts.author !== undefined ? opts.author : savedCfg.defaultAuthor || '';
  const redactInternal = Boolean(opts.redactInternal || savedCfg.redactInternal);
  const scanDirs = [
    ...normalizePathList(opts.scanDirs),
    ...(opts.allWatched ? normalizePathList(savedCfg.watchDirs) : []),
  ];
  const explicitRepos = [
    ...normalizePathList(opts.repos),
    ...(opts.allWatched ? normalizePathList(savedCfg.watchRepos) : []),
  ];
  if (scanDirs.length > 0 || explicitRepos.length > 0 || opts.allWatched) {
    return collectMultiRepoContext({
      scanDirs,
      repos: explicitRepos,
      maxDepth: opts.maxDepth ? Number(opts.maxDepth) : 2,
      since,
      author,
      redactInternal,
      projectName: opts.projectName,
      highlights: opts.highlights,
      pitfalls: opts.pitfalls,
      nextSteps: opts.nextSteps,
    });
  }
  return collectGitContext({
    repoPath,
    projectName: opts.projectName,
    since,
    author,
    redactInternal,
    highlights: opts.highlights,
    pitfalls: opts.pitfalls,
    nextSteps: opts.nextSteps,
  });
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
      ? `branch "${gitCtx.branch}" · ${gitCtx.commits.length} commits (+${gitCtx.stats.insertions}/-${gitCtx.stats.deletions})`
      : 'not a git repository',
  });

  const inspected = inspectConfig({ repoPath });
  const watchedDirs = normalizePathList(savedCfg.watchDirs);
  const watchedRepos = normalizePathList(savedCfg.watchRepos);
  const discovered = watchedDirs.length || watchedRepos.length ? discoverGitRepos({ scanDirs: watchedDirs, repos: watchedRepos }) : [];
  checks.push({
    id: 'config',
    label: 'Configuration',
    status: 'ok',
    detail: `out=${savedCfg.outputDir || 'out'}, channel=${savedCfg.defaultReportChannel || 'feishu'}, watched=${discovered.length}`,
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
  const [sub = 'show', key, ...rest] = opts.positionals;
  const val = rest.join(' ');
  if (sub === 'show') {
    const info = inspectConfig({ repoPath });
    console.log(JSON.stringify({ config: info.maskedConfig, sources: info.sources }, null, 2));
    return;
  }
  if (sub === 'set') {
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
  throw new CliError(`Unknown config subcommand "${sub}". Use: show | set | reset`);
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

  const repoPath = opts.repoPath || process.cwd();
  const savedCfg = loadConfig({ repoPath });

  if (command === 'doctor') {
    await runDoctor(opts, savedCfg);
    return;
  }
  if (command === 'config') {
    handleConfig(opts);
    return;
  }

  if (command === 'send-report') {
    const period = opts.period === 'weekly' ? 'weekly' : 'daily';
    const template = opts.template || (opts.period === 'weekly' ? 'weekly' : savedCfg.defaultTemplate || 'daily');
    if (!SUPPORTED_REPORT_TEMPLATES.includes(template)) {
      throw new CliError(`Unsupported template "${template}". Valid: ${SUPPORTED_REPORT_TEMPLATES.join(', ')}`);
    }
    const channel = opts.channel || savedCfg.defaultReportChannel || 'feishu';
    if (!SUPPORTED_REPORT_CHANNELS.includes(channel)) {
      throw new CliError(`Unsupported channel "${channel}". Valid: ${SUPPORTED_REPORT_CHANNELS.join(', ')}`);
    }
    const since = opts.since || (period === 'weekly' || template === 'weekly' ? '7 days ago' : '24 hours ago');
    const rawContext = collectCliContext(opts, savedCfg, { repoPath, since });
    const { context, title, aiSummary } = await maybeEnrichWithAI({ opts, savedCfg, context: rawContext, repoPath, since });
    const ticketBaseUrl = opts.ticketBaseUrl || savedCfg.ticketBaseUrl || '';
    const report = formatWorkReport(context, { period, template, title, ticketBaseUrl });
    const result = await sendWorkReport({
      channel,
      endpoint: opts.endpoint || savedCfg.reportEndpoint || undefined,
      token: opts.token || savedCfg.reportToken || undefined,
      groupId: opts.groupId || savedCfg.qqGroupId || undefined,
      userId: opts.userId || savedCfg.qqUserId || undefined,
      report,
      plainWebhook: Boolean(opts.plainWebhook),
      dryRun: opts.dryRun !== false,
    });
    console.log(JSON.stringify({ ...result, template, authorFilter: context.authorFilter || '', tickets: context.tickets || [], ...(aiSummary ? { aiSummary } : {}) }, null, 2));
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
      projectName: opts.projectName || gitCtx.projectName || 'Project',
      since,
      githubRepo: inferredRepo,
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
        groupId: opts.groupId || savedCfg.qqGroupId || undefined,
        userId: opts.userId || savedCfg.qqUserId || undefined,
        report: written.report,
        dryRun: opts.dryRun !== false,
      });
    }

    let issueResult = null;
    if (opts.createIssues) {
      issueResult = createGitHubIssuesFromDrafts({
        drafts: written.issueDrafts,
        repo: inferredRepo,
        dryRun: opts.dryRun !== false,
        ghBin: savedCfg.ghBin || 'gh',
      });
    }

    const payload = {
      ok: true,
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
    if (opts.fromFeedback) {
      const seeds = loadNextDevlogSeeds(opts.fromFeedback);
      if (seeds.length > 0) opts.nextSteps = [...opts.nextSteps, ...seeds];
    }
    const since = opts.since || '24 hours ago';
    const rawContext = collectCliContext(opts, savedCfg, { repoPath, since });
    const { context, title, aiSummary } = await maybeEnrichWithAI({ opts, savedCfg, context: rawContext, repoPath, since });
    const brief = formatExecutiveBrief(context, { title });

    if (command === 'generate') {
      const outputDir = opts.outputDir || savedCfg.outputDir || 'out';
      const template = opts.template || savedCfg.defaultTemplate || 'daily';
      const ticketBaseUrl = opts.ticketBaseUrl || savedCfg.ticketBaseUrl || '';
      const { bundleDir, files } = writeBriefBundle(context, brief, { outputDir, template, ticketBaseUrl });
      const opened = opts.open ? openInBrowser(files.preview).ok : false;
      if (opts.json) {
        console.log(JSON.stringify({ ok: true, projectName: context.projectName, branch: context.branch, authorFilter: context.authorFilter || '', tickets: context.tickets || [], template, commits: context.commits.length, stats: context.stats, bundleDir, files, opened, ...(aiSummary ? { aiSummary } : {}) }, null, 2));
        return;
      }
      console.log(`✅ Executive brief generated: ${bundleDir}`);
      console.log(`   Preview UI : ${files.preview}`);
      console.log(`   Work Daily : ${files.workDailyMd}`);
      console.log(`   KPI Deck   : 4 slides (1080×1440) + 16:9 card`);
      return;
    }

    const mode = opts.mode || 'devlog_file';
    const result = publishToGitHub({
      mode,
      repoPath,
      repo: opts.ghRepo,
      tag: opts.tag,
      title: brief.platforms.github.title,
      body: brief.platforms.github.content,
      dryRun: opts.dryRun !== false,
      ghBin: savedCfg.ghBin || 'gh',
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  throw new CliError(`Unknown command: "${command}".`, 'git-brief --help');
}

function isDirect() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isDirect()) {
  main().catch((err) => {
    console.error(`❌ ${err?.message || String(err)}`);
    if (err?.hint) console.error(`💡 ${err.hint}`);
    process.exitCode = 1;
  });
}
