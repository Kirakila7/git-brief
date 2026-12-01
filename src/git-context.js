import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { analyzeGitContext, resolveDateWindow } from './analytics.js';

const IGNORED_SCAN_DIRS = new Set([
  'node_modules',
  '.git',
  'out',
  'dist',
  'build',
  '.next',
  '.cache',
  'vendor',
  '.venv',
  '__pycache__',
]);

const EMPTY_TREE_SHA = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

const PRIVATE_IP_RE =
  /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g;
const INTERNAL_HOST_RE =
  /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|corp|local|lan|intranet)\b/gi;
const SECRET_TOKEN_RE =
  /\b(?:sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[a-zA-Z0-9-]{10,})\b/g;

function expandHome(rawPath) {
  if (rawPath === '~') return homedir();
  if (rawPath.startsWith('~/')) return join(homedir(), rawPath.slice(2));
  return rawPath;
}

export function normalizePathList(input) {
  if (!input) return [];
  const rawItems = Array.isArray(input) ? input : [input];
  const out = [];
  for (const item of rawItems) {
    if (typeof item !== 'string') continue;
    for (const part of item.split(',')) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      out.push(resolve(expandHome(trimmed)));
    }
  }
  return out;
}

function hasGitMarker(dirPath) {
  try {
    const st = statSync(join(dirPath, '.git'));
    return st.isDirectory() || st.isFile();
  } catch {
    return false;
  }
}

function canonicalPathKey(targetPath) {
  try {
    return realpathSync(targetPath);
  } catch {
    return resolve(targetPath);
  }
}

function runGit(repoPath, args) {
  try {
    return execFileSync('git', ['-C', repoPath, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch {
    return '';
  }
}

function parseShortstat(statText) {
  const filesMatch = statText.match(/(\d+)\s+files?\s+changed/);
  const insMatch = statText.match(/(\d+)\s+insertions?\(\+\)/);
  const delMatch = statText.match(/(\d+)\s+deletions?\(-\)/);
  return {
    filesChanged: filesMatch ? Number(filesMatch[1]) : 0,
    insertions: insMatch ? Number(insMatch[1]) : 0,
    deletions: delMatch ? Number(delMatch[1]) : 0,
  };
}

function parseNumstatOutput(numstatText) {
  const files = new Set();
  let insertions = 0;
  let deletions = 0;
  for (const line of String(numstatText || '').split('\n')) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m) continue;
    if (m[1] !== '-') insertions += Number(m[1]) || 0;
    if (m[2] !== '-') deletions += Number(m[2]) || 0;
    const file = m[3].trim();
    if (file) files.add(file);
  }
  return {
    stats: { filesChanged: files.size, insertions, deletions },
    changedFiles: [...files].slice(0, 30),
  };
}

function normalizeRepoName(remoteUrl, repoPath) {
  if (remoteUrl) {
    const cleaned = remoteUrl.replace(/\.git$/, '');
    const match = cleaned.match(/[:/]([^/:]+\/[^/:]+)$/);
    if (match) return match[1];
  }
  return basename(repoPath);
}

/**
 * Resolve `--author me|self|<pattern>` against local git config.
 */
export function resolveGitAuthor(repoPath, rawAuthor) {
  if (!rawAuthor || typeof rawAuthor !== 'string') return '';
  const trimmed = rawAuthor.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase() === 'me' || trimmed.toLowerCase() === 'self') {
    const email = runGit(repoPath, ['config', 'user.email']);
    if (email) return email;
    const name = runGit(repoPath, ['config', 'user.name']);
    return name || '';
  }
  return trimmed;
}

/**
 * Extract unique Jira/Linear (`PROJ-123`) and GitHub Issue (`#42`) ticket IDs.
 */
export function extractTickets({ branch = '', commits = [], highlights = [] } = {}) {
  const found = new Set();
  const sources = [
    branch,
    ...(commits || []).map((c) => c?.subject || ''),
    ...(highlights || []),
  ];
  const jiraRe = /\b([A-Z]{2,10}-\d{1,6})\b/g;
  const issueRe = /(?:^|[\s([（])#(\d{1,6})\b/g;

  for (const text of sources) {
    const str = String(text || '');
    for (const m of str.matchAll(jiraRe)) {
      found.add(m[1]);
    }
    for (const m of str.matchAll(issueRe)) {
      found.add(`#${m[1]}`);
    }
  }
  return [...found];
}

/**
 * Redact internal hostnames, private RFC1918 IPs, and leaked secrets for safe external sharing.
 */
export function redactInternalText(text = '') {
  return String(text || '')
    .replace(SECRET_TOKEN_RE, '[REDACTED_SECRET]')
    .replace(PRIVATE_IP_RE, '[INTERNAL_IP]')
    .replace(INTERNAL_HOST_RE, '[INTERNAL_HOST]');
}

function buildAuthorBreakdown(commits = []) {
  const counts = new Map();
  for (const c of commits || []) {
    const name = String(c?.author || 'unknown').trim() || 'unknown';
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([author, count]) => ({ author, commits: count }))
    .sort((a, b) => b.commits - a.commits || a.author.localeCompare(b.author));
}

function applyRedaction(context, enabled) {
  if (!enabled) return context;
  const clean = (s) => redactInternalText(s);
  const redacted = {
    ...context,
    redactedInternal: true,
    branch: clean(context.branch),
    commits: (context.commits || []).map((c) => ({
      ...c,
      subject: clean(c.subject),
      ...(c.displaySubject ? { displaySubject: clean(c.displaySubject) } : {}),
    })),
    highlights: (context.highlights || []).map(clean),
    pitfalls: (context.pitfalls || []).map(clean),
    nextSteps: (context.nextSteps || []).map(clean),
    projects: context.projects
      ? context.projects.map((p) => ({
          ...p,
          branch: clean(p.branch),
          commits: (p.commits || []).map((c) => ({ ...c, subject: clean(c.subject) })),
        }))
      : undefined,
  };
  return {
    ...redacted,
    analytics: analyzeGitContext(redacted),
  };
}

/**
 * Collect git commit history, diff stats, tickets, author breakdown, and engineering analytics.
 */
export function collectGitContext({
  repoPath = process.cwd(),
  since = '24 hours ago',
  until = '',
  rangePreset = '',
  maxCommits = 40,
  author = '',
  redactInternal = false,
  projectName,
  highlights = [],
  pitfalls = [],
  nextSteps = [],
} = {}) {
  const window = resolveDateWindow({ since, until, preset: rangePreset });
  const isGitRepo = runGit(repoPath, ['rev-parse', '--is-inside-work-tree']) === 'true';

  if (!isGitRepo) {
    const base = {
      isGitRepo: false,
      repoPath,
      projectName: projectName || basename(repoPath),
      branch: 'local',
      since: window.since || since,
      until: window.until,
      rangeLabel: window.label,
      lastTag: '',
      workingTreeChanges: 0,
      authorFilter: author || '',
      authorBreakdown: [],
      tickets: extractTickets({ highlights }),
      commits: [],
      stats: { filesChanged: 0, insertions: 0, deletions: 0 },
      changedFiles: [],
      highlights: Array.isArray(highlights) ? highlights : [],
      pitfalls: Array.isArray(pitfalls) ? pitfalls : [],
      nextSteps: Array.isArray(nextSteps) ? nextSteps : [],
      collectedAt: new Date().toISOString(),
    };
    const withAnalytics = { ...base, analytics: analyzeGitContext(base) };
    return applyRedaction(withAnalytics, redactInternal);
  }

  const branch = runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'main';
  const remoteUrl = runGit(repoPath, ['remote', 'get-url', 'origin']);
  const detectedName = normalizeRepoName(remoteUrl, repoPath);
  const resolvedAuthor = resolveGitAuthor(repoPath, author);
  const lastTag = runGit(repoPath, ['describe', '--tags', '--abbrev=0']);
  const porcelain = runGit(repoPath, ['status', '--porcelain']);
  const workingTreeChanges = porcelain ? porcelain.split('\n').filter(Boolean).length : 0;

  const logFormat = '%h%x1f%ad%x1f%an%x1f%s';
  const authorArgs = resolvedAuthor ? [`--author=${resolvedAuthor}`] : [];
  const timeArgs = [];
  let revRangeArg = [];

  if (window.preset === 'last-tag' && lastTag) {
    revRangeArg = [`${lastTag}..HEAD`];
  } else {
    if (window.since) timeArgs.push(`--since=${window.since}`);
    if (window.until) timeArgs.push(`--until=${window.until}`);
  }

  let rawLog = runGit(repoPath, [
    'log',
    ...revRangeArg,
    ...timeArgs,
    ...authorArgs,
    '-n',
    String(maxCommits),
    '--date=short',
    `--pretty=format:${logFormat}`,
  ]);

  if (!rawLog && !window.until && window.preset !== 'last-tag') {
    rawLog = runGit(repoPath, [
      'log',
      ...authorArgs,
      '-n',
      String(Math.min(maxCommits, 5)),
      '--date=short',
      `--pretty=format:${logFormat}`,
    ]);
  }

  const commits = rawLog
    ? rawLog.split('\n').filter(Boolean).map((line) => {
        const [sha, date, commitAuthor, subject] = line.split('\x1f');
        return { sha, date, author: commitAuthor, subject };
      })
    : [];

  let stats = { filesChanged: 0, insertions: 0, deletions: 0 };
  let changedFiles = [];

  if (commits.length > 0) {
    if (resolvedAuthor || window.until) {
      // Use numstat over exact matched commit list for author or bounded date windows
      const numstatRaw = runGit(repoPath, [
        'log',
        ...revRangeArg,
        ...timeArgs,
        ...authorArgs,
        '-n',
        String(commits.length),
        '--numstat',
        '--pretty=tformat:',
      ]);
      const parsed = parseNumstatOutput(numstatRaw);
      stats = parsed.stats;
      changedFiles = parsed.changedFiles;
    } else {
      const oldest = commits[commits.length - 1].sha;
      const parentExists = runGit(repoPath, ['rev-parse', '--verify', `${oldest}^`]);
      const range = parentExists ? `${oldest}^..HEAD` : `${EMPTY_TREE_SHA}..HEAD`;

      const shortstat = runGit(repoPath, ['diff', '--shortstat', range]);
      stats = parseShortstat(shortstat);

      const filesRaw = runGit(repoPath, ['diff', '--name-only', range]);
      changedFiles = filesRaw ? filesRaw.split('\n').filter(Boolean).slice(0, 30) : [];
    }
  }

  const rangeLabel =
    window.preset === 'last-tag' && lastTag ? `${lastTag}..HEAD` : window.label;

  const base = {
    isGitRepo: true,
    repoPath,
    projectName: projectName || detectedName,
    branch,
    since: window.since || (lastTag ? `${lastTag}..HEAD` : since),
    until: window.until,
    rangeLabel,
    lastTag,
    workingTreeChanges,
    authorFilter: resolvedAuthor,
    authorBreakdown: buildAuthorBreakdown(commits),
    tickets: extractTickets({ branch, commits, highlights }),
    commits,
    stats,
    changedFiles,
    highlights: Array.isArray(highlights) ? highlights : [],
    pitfalls: Array.isArray(pitfalls) ? pitfalls : [],
    nextSteps: Array.isArray(nextSteps) ? nextSteps : [],
    collectedAt: new Date().toISOString(),
  };
  const withAnalytics = { ...base, analytics: analyzeGitContext(base) };
  return applyRedaction(withAnalytics, redactInternal);
}

export function discoverGitRepos({ scanDirs = [], repos = [], maxDepth = 2 } = {}) {
  const depthLimit = Math.max(
    0,
    Number.isFinite(Number(maxDepth)) ? Math.floor(Number(maxDepth)) : 2
  );
  const seen = new Set();
  const discovered = [];

  function addRepo(candidatePath) {
    const resolved = resolve(candidatePath);
    const key = canonicalPathKey(resolved);
    if (seen.has(key)) return;
    seen.add(key);
    discovered.push(resolved);
  }

  for (const explicitRepo of normalizePathList(repos)) {
    try {
      if (!existsSync(explicitRepo) || !statSync(explicitRepo).isDirectory()) continue;
    } catch {
      continue;
    }
    if (
      hasGitMarker(explicitRepo) ||
      runGit(explicitRepo, ['rev-parse', '--is-inside-work-tree']) === 'true'
    ) {
      addRepo(explicitRepo);
    }
  }

  function walk(dirPath, depth) {
    try {
      if (!statSync(dirPath).isDirectory()) return;
    } catch {
      return;
    }
    if (hasGitMarker(dirPath)) {
      addRepo(dirPath);
      return;
    }
    if (depth >= depthLimit) return;
    let entries;
    try {
      entries = readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isDirectory() || IGNORED_SCAN_DIRS.has(entry.name)) continue;
      walk(join(dirPath, entry.name), depth + 1);
    }
  }

  for (const rootDir of normalizePathList(scanDirs)) {
    walk(rootDir, 0);
  }
  return discovered;
}

export function collectMultiRepoContext({
  scanDirs = [],
  repos = [],
  since = '24 hours ago',
  until = '',
  rangePreset = '',
  maxCommitsPerRepo = 15,
  maxDepth = 2,
  author = '',
  redactInternal = false,
  projectName,
  highlights = [],
  pitfalls = [],
  nextSteps = [],
} = {}) {
  const window = resolveDateWindow({ since, until, preset: rangePreset });
  const discoveredRepos = discoverGitRepos({ scanDirs, repos, maxDepth });
  const perRepoLimit = Math.max(1, Number(maxCommitsPerRepo) || 15);
  const logFormat = '%h%x1f%ad%x1f%an%x1f%s%x1f%ct';
  const activeProjectsWithTs = [];
  let effectiveAuthorFilter = '';
  let totalWorkingTreeChanges = 0;

  for (const repoPath of discoveredRepos) {
    const isWorkTree = runGit(repoPath, ['rev-parse', '--is-inside-work-tree']) === 'true';
    if (!isWorkTree) continue;

    const resolvedAuthor = resolveGitAuthor(repoPath, author);
    if (resolvedAuthor && !effectiveAuthorFilter) effectiveAuthorFilter = resolvedAuthor;
    const authorArgs = resolvedAuthor ? [`--author=${resolvedAuthor}`] : [];
    const lastTag = runGit(repoPath, ['describe', '--tags', '--abbrev=0']);
    const timeArgs = [];
    const revRangeArg = window.preset === 'last-tag' && lastTag ? [`${lastTag}..HEAD`] : [];
    if (revRangeArg.length === 0) {
      if (window.since) timeArgs.push(`--since=${window.since}`);
      if (window.until) timeArgs.push(`--until=${window.until}`);
    }

    const rawLog = runGit(repoPath, [
      'log',
      ...revRangeArg,
      ...timeArgs,
      ...authorArgs,
      '-n',
      String(perRepoLimit),
      '--date=short',
      `--pretty=format:${logFormat}`,
    ]);
    if (!rawLog) continue;

    const parsedCommits = rawLog
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, date, commitAuthor, subject, tsRaw] = line.split('\x1f');
        return { sha, date, author: commitAuthor, subject, _ts: Number(tsRaw) || 0 };
      });
    if (parsedCommits.length === 0) continue;

    const branch = runGit(repoPath, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'main';
    const remoteUrl = runGit(repoPath, ['remote', 'get-url', 'origin']);
    const detectedName = normalizeRepoName(remoteUrl, repoPath);
    const shortName = detectedName.includes('/')
      ? detectedName.split('/').pop() || basename(repoPath)
      : detectedName || basename(repoPath);
    const porcelain = runGit(repoPath, ['status', '--porcelain']);
    totalWorkingTreeChanges += porcelain ? porcelain.split('\n').filter(Boolean).length : 0;

    let stats;
    let changedFiles;
    if (resolvedAuthor || window.until) {
      const numstatRaw = runGit(repoPath, [
        'log',
        ...revRangeArg,
        ...timeArgs,
        ...authorArgs,
        '-n',
        String(parsedCommits.length),
        '--numstat',
        '--pretty=tformat:',
      ]);
      const parsed = parseNumstatOutput(numstatRaw);
      stats = parsed.stats;
      changedFiles = parsed.changedFiles;
    } else {
      const oldest = parsedCommits[parsedCommits.length - 1].sha;
      const parentExists = Boolean(runGit(repoPath, ['rev-parse', '--verify', `${oldest}^`]));
      const range = parentExists ? `${oldest}^..HEAD` : `${EMPTY_TREE_SHA}..HEAD`;
      stats = parseShortstat(runGit(repoPath, ['diff', '--shortstat', range]));
      const filesRaw = runGit(repoPath, ['diff', '--name-only', range]);
      changedFiles = filesRaw ? filesRaw.split('\n').filter(Boolean).slice(0, 20) : [];
    }

    const latestTs = parsedCommits[0]?._ts || 0;
    const repoCommits = parsedCommits.map(({ _ts, ...c }) => ({
      ...c,
      project: shortName,
    }));

    activeProjectsWithTs.push({
      projectName: detectedName,
      shortName,
      repoPath,
      branch,
      lastTag,
      commits: repoCommits,
      stats,
      changedFiles,
      _latestTs: latestTs,
    });
  }

  activeProjectsWithTs.sort(
    (a, b) => b._latestTs - a._latestTs || a.shortName.localeCompare(b.shortName)
  );
  const projects = activeProjectsWithTs.map(({ _latestTs, ...proj }) => proj);

  const stats = projects.reduce(
    (acc, proj) => {
      acc.filesChanged += proj.stats.filesChanged || 0;
      acc.insertions += proj.stats.insertions || 0;
      acc.deletions += proj.stats.deletions || 0;
      return acc;
    },
    { filesChanged: 0, insertions: 0, deletions: 0 }
  );

  const commits = [];
  const changedFiles = [];
  for (const proj of projects) {
    for (const c of proj.commits) {
      commits.push({
        ...c,
        project: proj.shortName,
        projectName: proj.projectName,
        displaySubject: `[${proj.shortName}] ${c.subject}`,
      });
    }
    for (const file of proj.changedFiles) {
      if (changedFiles.length < 40) changedFiles.push(`${proj.shortName}/${file}`);
    }
  }

  const normalizedScanDirs = normalizePathList(scanDirs);
  const resolvedProjectName =
    projectName ||
    (projects.length > 0
      ? `多项目开发汇总 (${projects.length} 个仓库)`
      : '多项目开发汇总 (0 个活跃仓库)');

  const base = {
    isMultiRepo: true,
    isGitRepo: projects.length > 0,
    repoPath: projects[0]?.repoPath || discoveredRepos[0] || normalizedScanDirs[0] || process.cwd(),
    scannedRepoCount: discoveredRepos.length,
    activeRepoCount: projects.length,
    projects,
    projectName: resolvedProjectName,
    branch: 'multi',
    since: window.since || since,
    until: window.until,
    rangeLabel: window.label,
    lastTag: '',
    workingTreeChanges: totalWorkingTreeChanges,
    authorFilter: effectiveAuthorFilter,
    authorBreakdown: buildAuthorBreakdown(commits),
    tickets: extractTickets({ commits, highlights }),
    commits,
    stats,
    changedFiles,
    highlights: Array.isArray(highlights) ? highlights : [],
    pitfalls: Array.isArray(pitfalls) ? pitfalls : [],
    nextSteps: Array.isArray(nextSteps) ? nextSteps : [],
    collectedAt: new Date().toISOString(),
  };
  const withAnalytics = { ...base, analytics: analyzeGitContext(base) };
  return applyRedaction(withAnalytics, redactInternal);
}
