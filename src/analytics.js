export const SUPPORTED_DATE_PRESETS = [
  'today',
  'yesterday',
  'this-week',
  'last-week',
  'this-month',
  'last-month',
  'this-quarter',
  'last-tag',
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function formatIsoDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0);
}

function endOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999);
}

/**
 * Resolve smart workplace date presets (`today`, `this-week`, `last-week`,
 * `this-month`, `last-month`, `this-quarter`, `last-tag`) into git-compatible
 * `{ since, until, preset, label }`.
 */
export function resolveDateWindow({ since = '', until = '', preset = '', now = new Date() } = {}) {
  const ref = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const rawKey = String(preset || since || '').trim().toLowerCase();

  if (rawKey === 'today') {
    const start = startOfDay(ref);
    return {
      preset: 'today',
      since: `${formatIsoDate(start)} 00:00:00`,
      until: until || '',
      label: `Today (${formatIsoDate(start)})`,
    };
  }

  if (rawKey === 'yesterday') {
    const y = new Date(ref);
    y.setDate(y.getDate() - 1);
    const dStr = formatIsoDate(y);
    return {
      preset: 'yesterday',
      since: `${dStr} 00:00:00`,
      until: until || `${dStr} 23:59:59`,
      label: `Yesterday (${dStr})`,
    };
  }

  if (rawKey === 'this-week') {
    const day = ref.getDay(); // 0=Sun..6=Sat
    const diffToMon = (day + 6) % 7;
    const mon = startOfDay(new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - diffToMon));
    return {
      preset: 'this-week',
      since: `${formatIsoDate(mon)} 00:00:00`,
      until: until || '',
      label: `This Week (${formatIsoDate(mon)} ~ ${formatIsoDate(ref)})`,
    };
  }

  if (rawKey === 'last-week') {
    const day = ref.getDay();
    const diffToMon = (day + 6) % 7;
    const thisMon = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - diffToMon);
    const lastMon = new Date(thisMon.getFullYear(), thisMon.getMonth(), thisMon.getDate() - 7);
    const lastSun = new Date(thisMon.getFullYear(), thisMon.getMonth(), thisMon.getDate() - 1);
    return {
      preset: 'last-week',
      since: `${formatIsoDate(lastMon)} 00:00:00`,
      until: until || `${formatIsoDate(lastSun)} 23:59:59`,
      label: `Last Week (${formatIsoDate(lastMon)} ~ ${formatIsoDate(lastSun)})`,
    };
  }

  if (rawKey === 'this-month') {
    const first = new Date(ref.getFullYear(), ref.getMonth(), 1);
    return {
      preset: 'this-month',
      since: `${formatIsoDate(first)} 00:00:00`,
      until: until || '',
      label: `This Month (${formatIsoDate(first)} ~ ${formatIsoDate(ref)})`,
    };
  }

  if (rawKey === 'last-month') {
    const first = new Date(ref.getFullYear(), ref.getMonth() - 1, 1);
    const last = endOfDay(new Date(ref.getFullYear(), ref.getMonth(), 0));
    return {
      preset: 'last-month',
      since: `${formatIsoDate(first)} 00:00:00`,
      until: until || `${formatIsoDate(last)} 23:59:59`,
      label: `Last Month (${formatIsoDate(first)} ~ ${formatIsoDate(last)})`,
    };
  }

  if (rawKey === 'this-quarter') {
    const qMonth = Math.floor(ref.getMonth() / 3) * 3;
    const first = new Date(ref.getFullYear(), qMonth, 1);
    const qNum = Math.floor(ref.getMonth() / 3) + 1;
    return {
      preset: 'this-quarter',
      since: `${formatIsoDate(first)} 00:00:00`,
      until: until || '',
      label: `Q${qNum} ${ref.getFullYear()} (${formatIsoDate(first)} ~ ${formatIsoDate(ref)})`,
    };
  }

  if (rawKey === 'last-tag') {
    return {
      preset: 'last-tag',
      since: '',
      until: until || '',
      label: 'Since Last Tag',
    };
  }

  const effectiveSince = String(since || '24 hours ago').trim() || '24 hours ago';
  return {
    preset: '',
    since: effectiveSince,
    until: String(until || '').trim(),
    label: until ? `${effectiveSince} ~ ${until}` : effectiveSince,
  };
}

export function classifyCommitType(subject = '') {
  const bare = String(subject || '')
    .trim()
    .replace(/^\[[^\]]+\]\s*/, '');
  const m = bare.match(/^(feat|fix|perf|refactor|docs|test|chore|ci|build|style|revert)(?:\([^)]+\))?(!)?:/i);
  if (!m) {
    return { type: 'other', breaking: /BREAKING CHANGE/i.test(bare) };
  }
  const raw = m[1].toLowerCase();
  const type = raw === 'ci' || raw === 'build' || raw === 'style' ? 'chore' : raw;
  return { type, breaking: Boolean(m[2]) || /BREAKING CHANGE/i.test(bare) };
}

function extractModuleKey(filePath = '') {
  const clean = String(filePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean) return 'root';
  const parts = clean.split('/').filter(Boolean);
  if (parts.length === 1) return '(root)';
  if (parts.length === 2) return `${parts[0]}/`;
  return `${parts[0]}/${parts[1]}/`;
}

/**
 * Compute structured engineering insights, commit breakdown, module hotspots,
 * PR links, breaking changes, and hygiene signals from collected git context.
 */
export function analyzeGitContext(context = {}) {
  const commits = Array.isArray(context.commits) ? context.commits : [];
  const changedFiles = Array.isArray(context.changedFiles) ? context.changedFiles : [];
  const stats = context.stats || { filesChanged: 0, insertions: 0, deletions: 0 };

  const typeCounts = {
    feat: 0,
    fix: 0,
    perf: 0,
    refactor: 0,
    docs: 0,
    test: 0,
    chore: 0,
    other: 0,
  };
  const dayMap = new Map();
  const prSet = new Set();
  const breakingChanges = [];

  for (const c of commits) {
    const subj = c?.subject || '';
    const { type, breaking } = classifyCommitType(subj);
    typeCounts[type] = (typeCounts[type] || 0) + 1;
    if (breaking) {
      breakingChanges.push({ sha: c.sha || '', subject: subj, project: c.project || '' });
    }
    if (c.date) {
      dayMap.set(c.date, (dayMap.get(c.date) || 0) + 1);
    }
    for (const m of subj.matchAll(/(?:\(#(\d{1,6})\)|Merge pull request #(\d{1,6}))/gi)) {
      const id = m[1] || m[2];
      if (id) prSet.add(`#${id}`);
    }
  }

  const totalCommits = commits.length;
  const commitBreakdown = Object.entries(typeCounts)
    .filter(([, count]) => count > 0)
    .map(([type, count]) => ({
      type,
      count,
      percent: totalCommits > 0 ? Math.round((count / totalCommits) * 100) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  const dailyCounts = [...dayMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, count]) => ({ date, commits: count }));

  const moduleMap = new Map();
  for (const f of changedFiles) {
    const key = extractModuleKey(f);
    moduleMap.set(key, (moduleMap.get(key) || 0) + 1);
  }
  const hotspots = [...moduleMap.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([module, files]) => ({ module, files }));

  const hygieneSignals = [];
  if (breakingChanges.length > 0) {
    hygieneSignals.push({
      level: 'warn',
      code: 'BREAKING_CHANGE',
      message: `Detected ${breakingChanges.length} breaking change commit(s); highlight migration notes before release.`,
    });
  }
  if ((context.workingTreeChanges || 0) > 0) {
    hygieneSignals.push({
      level: 'warn',
      code: 'DIRTY_WORKTREE',
      message: `${context.workingTreeChanges} uncommitted file(s) in working tree are excluded from commit stats.`,
    });
  }
  const totalChurn = (stats.insertions || 0) + (stats.deletions || 0);
  if (totalChurn >= 1500 && totalCommits > 0 && totalChurn / totalCommits >= 600) {
    hygieneSignals.push({
      level: 'info',
      code: 'LARGE_DIFF_BATCH',
      message: `High average diff size (~${Math.round(totalChurn / totalCommits)} lines/commit); consider splitting large PRs for faster review.`,
    });
  }
  if (totalCommits > 0 && typeCounts.test === 0 && (typeCounts.feat > 0 || typeCounts.fix > 0)) {
    hygieneSignals.push({
      level: 'info',
      code: 'NO_TEST_COMMIT_TAG',
      message: 'Feature/fix commits detected without explicit `test:` commits; verify regression coverage before sign-off.',
    });
  }
  if (context.redactedInternal) {
    hygieneSignals.push({
      level: 'info',
      code: 'INTERNAL_REDACTED',
      message: 'Enterprise internal redaction active (private IPs, internal hostnames, and secrets masked).',
    });
  }

  const netLines = (stats.insertions || 0) - (stats.deletions || 0);
  return {
    totalCommits,
    activeDays: dailyCounts.length,
    dailyCounts,
    commitBreakdown,
    typeCounts,
    hotspots,
    pullRequests: [...prSet],
    breakingChanges,
    hygieneSignals,
    netLines,
    summaryLine: `${totalCommits} commits · ${dailyCounts.length} active day(s) · ${stats.filesChanged || 0} files (+${stats.insertions || 0}/-${stats.deletions || 0})`,
  };
}

function escapeCsvCell(value = '') {
  let str = String(value ?? '');
  // Guard against spreadsheet formula injection (=, +, -, @, tab, CR)
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Export commits to RFC 4180 CSV with spreadsheet formula-injection protection.
 */
export function formatCommitsCsv(context = {}) {
  const header = ['date', 'sha', 'author', 'project', 'type', 'tickets', 'subject'];
  const rows = [header.join(',')];
  const commits = Array.isArray(context.commits) ? context.commits : [];

  for (const c of commits) {
    const subj = c?.subject || '';
    const { type } = classifyCommitType(subj);
    const tickets = [];
    for (const m of subj.matchAll(/\b([A-Z]{2,10}-\d{1,6})\b/g)) tickets.push(m[1]);
    for (const m of subj.matchAll(/(?:^|[\s([（])#(\d{1,6})\b/g)) tickets.push(`#${m[1]}`);
    rows.push(
      [
        c.date || '',
        c.sha || '',
        c.author || '',
        c.project || context.projectName || '',
        type,
        [...new Set(tickets)].join(' '),
        subj,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  return `${rows.join('\n')}\n`;
}
