import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { analyzeGitContext, formatCommitsCsv } from './analytics.js';
import {
  renderExecutiveCoverSvg,
  renderExecutiveDeckSvg,
  renderExecutiveHorizontalSvg,
} from './brief-renderer.js';
import { formatWorkReport } from './work-report.js';

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const TYPE_COLORS = {
  feat: '#2563EB',
  fix: '#DC2626',
  perf: '#059669',
  refactor: '#7C3AED',
  docs: '#0284C7',
  test: '#D97706',
  chore: '#64748B',
  other: '#94A3B8',
};

export function buildExecutiveWorkbenchHtml(
  brief,
  slides,
  horizontalSvg,
  workReport,
  { standupReport, execReport, releaseReport, perfReport, context, commitsCsv } = {}
) {
  const analytics = context?.analytics || analyzeGitContext(context || {});
  const slideCards = slides
    .map(
      (s, idx) => `
      <article class="card">
        <div class="card-head">
          <h3>${escapeHtml(s.label)}</h3>
          <button type="button" class="btn-secondary no-print" onclick="downloadPng('svg-slide-${idx}', 'brief-slide-${idx + 1}', 1080, 1440)">Export PNG</button>
        </div>
        <div class="svg-wrap" id="svg-slide-${idx}">${s.svg}</div>
      </article>`
    )
    .join('\n');

  const breakdownRows = (analytics.commitBreakdown || [])
    .map(
      (b) => `
      <div class="bar-row">
        <div class="bar-label"><code>${escapeHtml(b.type)}</code> <span>${b.count} (${b.percent}%)</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.max(4, b.percent)}%;background:${TYPE_COLORS[b.type] || '#2563EB'};"></div></div>
      </div>`
    )
    .join('');

  const hotspotPills = (analytics.hotspots || [])
    .map((h) => `<span class="pill">${escapeHtml(h.module)} · ${h.files}</span>`)
    .join('');

  const signalRows = (analytics.hygieneSignals || [])
    .map(
      (s) =>
        `<div class="signal signal-${escapeHtml(s.level)}"><strong>${escapeHtml(s.code)}</strong> — ${escapeHtml(s.message)}</div>`
    )
    .join('');

  const copyBlocks = [
    { id: 'work-md', label: 'Team Work Report (Markdown · Feishu / DingTalk / Slack)', text: workReport.markdown },
    ...(standupReport ? [{ id: 'work-standup', label: '30-Second Standup (站会速报)', text: standupReport.qqText }] : []),
    ...(execReport ? [{ id: 'work-exec', label: 'Executive / PM Summary (向上汇报)', text: execReport.markdown }] : []),
    ...(releaseReport ? [{ id: 'work-release', label: 'Release Notes / Changelog (版本发布说明)', text: releaseReport.markdown }] : []),
    ...(perfReport ? [{ id: 'work-perf', label: 'Performance Self-Review / OKR (绩效自评举证)', text: perfReport.markdown }] : []),
    { id: 'work-plain', label: 'Team Work Report (Plain Text · WeCom / QQ)', text: workReport.qqText },
    ...(workReport.emailHtml ? [{ id: 'work-email', label: 'Email HTML Snippet (Gmail / Outlook)', text: workReport.emailHtml }] : []),
    ...(commitsCsv ? [{ id: 'work-csv', label: 'Commits Export (CSV · Excel / Bitable / Notion)', text: commitsCsv, downloadName: 'commits.csv' }] : []),
    { id: 'github', label: 'GitHub Release / DEVLOG.md', text: brief.platforms.github.content },
    { id: 'linkedin', label: 'LinkedIn Engineering Update', text: brief.platforms.linkedin.content },
    { id: 'devto', label: 'Dev.to Article (YAML Frontmatter)', text: brief.platforms.devto.content },
    { id: 'x', label: 'X (Twitter) <= 280 chars', text: brief.platforms.x.content, url: brief.platforms.x.intentUrl, urlLabel: 'Post on X ↗' },
    { id: 'bluesky', label: 'Bluesky <= 300 chars', text: brief.platforms.bluesky.content, url: brief.platforms.bluesky.intentUrl, urlLabel: 'Post on Bluesky ↗' },
    { id: 'reddit', label: 'Reddit Showoff', text: `${brief.platforms.reddit.title}\n\n${brief.platforms.reddit.content}`, url: brief.platforms.reddit.submitUrl, urlLabel: 'Submit to Reddit ↗' },
  ]
    .map(
      (b) => `
      <article class="card">
        <div class="card-head">
          <h3>${escapeHtml(b.label)}</h3>
          <div class="actions">
            <button type="button" class="btn-primary" onclick="copyField('${b.id}', this)">Copy</button>
            ${b.downloadName ? `<button type="button" class="btn-secondary" onclick="downloadText('${b.id}', '${escapeHtml(b.downloadName)}')">Download</button>` : ''}
            ${b.url ? `<a class="btn-ghost" href="${escapeHtml(b.url)}" target="_blank" rel="noreferrer">${escapeHtml(b.urlLabel)}</a>` : ''}
          </div>
        </div>
        <textarea id="${b.id}" rows="8">${escapeHtml(b.text)}</textarea>
      </article>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(brief.meta.title)} · git-brief</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Inter', sans-serif; background: #F8FAFC; color: #0F172A; }
    header { position: sticky; top: 0; z-index: 20; background: rgba(255,255,255,0.94); backdrop-filter: blur(10px); border-bottom: 1px solid #E2E8F0; padding: 14px 24px; }
    .header-inner { max-width: 1280px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
    .brand { display: flex; align-items: center; gap: 10px; }
    .badge { background: #0F172A; color: #93C5FD; font-family: ui-monospace, monospace; font-size: 12px; font-weight: 800; padding: 4px 10px; border-radius: 6px; }
    .badge-ok { background: #ECFDF5; color: #059669; border: 1px solid #A7F3D0; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 6px; }
    h1 { margin: 0; font-size: 18px; font-weight: 800; }
    .meta { color: #64748B; font-size: 13px; margin-top: 2px; }
    .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
    .tab-btn { border: 1px solid #CBD5E1; background: #FFF; color: #334155; padding: 7px 14px; border-radius: 8px; font-size: 13px; font-weight: 700; cursor: pointer; }
    .tab-btn.active { background: #2563EB; border-color: #2563EB; color: #FFF; }
    main { max-width: 1280px; margin: 0 auto; padding: 24px; }
    .section.hidden { display: none; }
    .bar { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 18px; }
    .grid-4 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 16px; }
    .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(380px, 100%), 1fr)); gap: 18px; }
    .card { background: #FFF; border: 1px solid #E2E8F0; border-radius: 14px; padding: 16px; box-shadow: 0 1px 3px rgba(15,23,42,0.05); }
    .card-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 12px; }
    .card-head h3 { margin: 0; font-size: 14px; font-weight: 700; color: #0F172A; }
    .actions { display: flex; gap: 8px; align-items: center; }
    .btn-primary { border: none; background: #2563EB; color: #FFF; padding: 7px 14px; border-radius: 8px; font-size: 13px; font-weight: 700; cursor: pointer; }
    .btn-secondary { border: 1px solid #CBD5E1; background: #F8FAFC; color: #0F172A; padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 700; cursor: pointer; }
    .btn-ghost { text-decoration: none; border: 1px solid #CBD5E1; color: #2563EB; padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 700; }
    .svg-wrap svg { width: 100%; height: auto; border-radius: 10px; display: block; border: 1px solid #E2E8F0; }
    .kpi-val { font-size: 26px; font-weight: 800; font-family: ui-monospace, monospace; margin-top: 4px; }
    .kpi-lbl { font-size: 12px; color: #64748B; font-weight: 700; text-transform: uppercase; }
    .bar-row { margin-bottom: 10px; }
    .bar-label { display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px; }
    .bar-track { height: 8px; background: #E2E8F0; border-radius: 999px; overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; }
    .pills { display: flex; flex-wrap: wrap; gap: 8px; }
    .pill { background: #EFF6FF; color: #1D4ED8; border: 1px solid #BFDBFE; font-family: ui-monospace, monospace; font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 999px; }
    .signal { font-size: 13px; padding: 10px 12px; border-radius: 8px; margin-bottom: 8px; }
    .signal-warn { background: #FFFBEB; border: 1px solid #FDE68A; color: #92400E; }
    .signal-info { background: #EFF6FF; border: 1px solid #BFDBFE; color: #1E40AF; }
    .email-frame { background: #F1F5F9; padding: 18px; border-radius: 12px; border: 1px solid #E2E8F0; }
    textarea { width: 100%; border: 1px solid #CBD5E1; border-radius: 10px; padding: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.5; color: #0F172A; background: #F8FAFC; resize: vertical; }
    @media print {
      header .tabs, .no-print, .actions, button { display: none !important; }
      body { background: #FFF; }
      header { position: static; border-bottom: 2px solid #0F172A; }
      .section.hidden { display: block !important; }
      .card { break-inside: avoid; box-shadow: none; border: 1px solid #CBD5E1; }
    }
  </style>
</head>
<body>
  <header>
    <div class="header-inner">
      <div>
        <div class="brand">
          <span class="badge">GIT-BRIEF</span>
          <h1>${escapeHtml(brief.meta.title)}</h1>
          ${context?.redactedInternal ? '<span class="badge-ok">SANITIZED</span>' : ''}
        </div>
        <div class="meta">${escapeHtml(brief.meta.statsLine)} · Minimalist Executive Workbench</div>
      </div>
      <nav class="tabs no-print">
        <button type="button" class="tab-btn active" data-tab="visuals" onclick="switchTab('visuals')">KPI Brief Cards</button>
        <button type="button" class="tab-btn" data-tab="insights" onclick="switchTab('insights')">Insights &amp; Email</button>
        <button type="button" class="tab-btn" data-tab="copy" onclick="switchTab('copy')">Reports &amp; Copy</button>
        <button type="button" class="tab-btn" data-tab="all" onclick="switchTab('all')">Show All</button>
        <button type="button" class="btn-secondary" onclick="window.print()">Print / PDF</button>
      </nav>
    </div>
  </header>

  <main>
    <section class="section" data-section="visuals">
      <div class="bar">
        <h2 style="margin:0;font-size:16px;">4-Slide Executive Brief (1080×1440)</h2>
        <button type="button" class="btn-primary no-print" onclick="exportAllPng(this)">Export All 4 PNGs</button>
      </div>
      <div class="grid-4">${slideCards}</div>
      <article class="card" style="margin-top:18px;">
        <div class="card-head">
          <h3>16:9 Landscape Work Brief (1600×900)</h3>
          <button type="button" class="btn-primary no-print" onclick="downloadPng('svg-horizontal', 'brief-horizontal', 1600, 900)">Export 16:9 PNG</button>
        </div>
        <div class="svg-wrap" id="svg-horizontal">${horizontalSvg}</div>
      </article>
    </section>

    <section class="section hidden" data-section="insights" style="margin-top:20px;">
      <div class="grid-4" style="margin-bottom:18px;">
        <div class="card"><div class="kpi-lbl">Commits</div><div class="kpi-val">${analytics.totalCommits}</div></div>
        <div class="card"><div class="kpi-lbl">Active Days</div><div class="kpi-val">${analytics.activeDays}</div></div>
        <div class="card"><div class="kpi-lbl">Tickets / PRs</div><div class="kpi-val">${(context?.tickets || []).length}</div></div>
        <div class="card"><div class="kpi-lbl">Net Lines</div><div class="kpi-val">${analytics.netLines >= 0 ? '+' : ''}${analytics.netLines}</div></div>
      </div>
      <div class="grid-2" style="margin-bottom:18px;">
        <article class="card">
          <div class="card-head"><h3>Commit Type Breakdown</h3></div>
          ${breakdownRows || '<p style="color:#64748B;font-size:13px;">No categorized commits in this window.</p>'}
        </article>
        <article class="card">
          <div class="card-head"><h3>Module Hotspots &amp; Engineering Signals</h3></div>
          <div class="pills" style="margin-bottom:14px;">${hotspotPills || '<span class="pill">No file changes</span>'}</div>
          ${signalRows || '<div class="signal signal-info">All engineering hygiene checks look clean.</div>'}
        </article>
      </div>
      ${workReport.emailHtml ? `<article class="card"><div class="card-head"><h3>Rendered Executive Email Preview</h3><button type="button" class="btn-primary no-print" onclick="copyField('work-email', this)">Copy HTML</button></div><div class="email-frame">${workReport.emailHtml}</div></article>` : ''}
    </section>

    <section class="section hidden" data-section="copy" style="margin-top:24px;">
      <div class="grid-2">${copyBlocks}</div>
    </section>
  </main>

  <script>
    function switchTab(id) {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === id));
      document.querySelectorAll('.section').forEach((s) => {
        s.classList.toggle('hidden', id !== 'all' && s.dataset.section !== id);
      });
    }

    async function copyField(id, btn) {
      const el = document.getElementById(id);
      if (!el) return;
      try {
        await navigator.clipboard.writeText(el.value);
      } catch (_) {
        el.select();
        document.execCommand('copy');
      }
      if (btn) {
        const old = btn.textContent;
        btn.textContent = 'Copied ✓';
        setTimeout(() => { btn.textContent = old; }, 1400);
      }
    }

    function downloadText(id, filename) {
      const el = document.getElementById(id);
      if (!el) return;
      const blob = new Blob([el.value], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.download = filename;
      a.href = url;
      a.click();
      URL.revokeObjectURL(url);
    }

    function downloadPng(containerId, filename, width, height) {
      return new Promise((resolve, reject) => {
        const svgEl = document.querySelector('#' + containerId + ' svg');
        if (!svgEl) return reject(new Error('SVG not found'));
        const serialized = new XMLSerializer().serializeToString(svgEl);
        const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          canvas.getContext('2d').drawImage(img, 0, 0, width, height);
          URL.revokeObjectURL(url);
          const a = document.createElement('a');
          a.download = filename + '.png';
          a.href = canvas.toDataURL('image/png');
          a.click();
          resolve();
        };
        img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
        img.src = url;
      });
    }

    async function exportAllPng(btn) {
      if (btn) btn.disabled = true;
      try {
        for (let i = 0; i < 4; i += 1) {
          await downloadPng('svg-slide-' + i, 'brief-slide-' + (i + 1), 1080, 1440);
          await new Promise((r) => setTimeout(r, 180));
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    }
  </script>
</body>
</html>
`;
}

export function writeBriefBundle(
  context,
  brief,
  { outputDir = 'out', template = 'daily', ticketBaseUrl = '', lang = 'zh' } = {}
) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeName = context.projectName
    .split('/')
    .pop()
    .replace(/[^a-zA-Z0-9_-]/g, '-');
  const bundleDir = resolve(outputDir, `${stamp}-${safeName}`);
  mkdirSync(bundleDir, { recursive: true });

  const workReport = formatWorkReport(context, { period: template === 'weekly' ? 'weekly' : 'daily', template, ticketBaseUrl, lang });
  const standupReport = formatWorkReport(context, { template: 'standup', ticketBaseUrl, lang });
  const execReport = formatWorkReport(context, { template: 'exec', ticketBaseUrl, lang });
  const releaseReport = formatWorkReport(context, { template: 'release', ticketBaseUrl, lang });
  const perfReport = formatWorkReport(context, { template: 'perf', ticketBaseUrl, lang });
  const commitsCsv = formatCommitsCsv(context);
  const slides = renderExecutiveDeckSvg(context, brief);
  const verticalSvg = renderExecutiveCoverSvg(context, brief);
  const horizontalSvg = renderExecutiveHorizontalSvg(context, brief);
  const previewHtml = buildExecutiveWorkbenchHtml(brief, slides, horizontalSvg, workReport, {
    standupReport,
    execReport,
    releaseReport,
    perfReport,
    context,
    commitsCsv,
  });

  const slideFiles = slides.map((s) => {
    const filePath = join(bundleDir, `${s.id}.svg`);
    writeFileSync(filePath, s.svg, 'utf8');
    return filePath;
  });

  const files = {
    github: join(bundleDir, 'github.md'),
    x: join(bundleDir, 'x.md'),
    reddit: join(bundleDir, 'reddit.md'),
    linkedin: join(bundleDir, 'linkedin.md'),
    bluesky: join(bundleDir, 'bluesky.md'),
    devto: join(bundleDir, 'devto.md'),
    workDailyMd: join(bundleDir, 'work-daily.md'),
    workDailyPlain: join(bundleDir, 'work-daily-plain.txt'),
    workStandupMd: join(bundleDir, 'work-standup.md'),
    workExecMd: join(bundleDir, 'work-exec.md'),
    workReleaseMd: join(bundleDir, 'work-release.md'),
    workPerfMd: join(bundleDir, 'work-perf.md'),
    workEmailHtml: join(bundleDir, 'work-email.html'),
    commitsCsv: join(bundleDir, 'commits.csv'),
    cardVertical: join(bundleDir, 'card-vertical.svg'),
    cardHorizontal: join(bundleDir, 'card-horizontal.svg'),
    slides: slideFiles,
    preview: join(bundleDir, 'preview.html'),
    manifest: join(bundleDir, 'bundle.json'),
  };

  writeFileSync(files.github, brief.platforms.github.content + '\n', 'utf8');
  writeFileSync(files.x, `${brief.platforms.x.content}\n\n---\n\n### Thread\n\n${brief.platforms.x.thread}\n\n---\n\nIntent URL: ${brief.platforms.x.intentUrl}\n`, 'utf8');
  writeFileSync(files.reddit, `# ${brief.platforms.reddit.title}\n\n${brief.platforms.reddit.content}\n\n---\n\nSubmit URL: ${brief.platforms.reddit.submitUrl}\n`, 'utf8');
  writeFileSync(files.linkedin, brief.platforms.linkedin.content + '\n', 'utf8');
  writeFileSync(files.bluesky, `${brief.platforms.bluesky.content}\n\n---\n\nIntent URL: ${brief.platforms.bluesky.intentUrl}\n`, 'utf8');
  writeFileSync(files.devto, brief.platforms.devto.content + '\n', 'utf8');
  writeFileSync(files.workDailyMd, workReport.markdown + '\n', 'utf8');
  writeFileSync(files.workDailyPlain, workReport.qqText + '\n', 'utf8');
  writeFileSync(files.workStandupMd, standupReport.markdown + '\n', 'utf8');
  writeFileSync(files.workExecMd, execReport.markdown + '\n', 'utf8');
  writeFileSync(files.workReleaseMd, releaseReport.markdown + '\n', 'utf8');
  writeFileSync(files.workPerfMd, perfReport.markdown + '\n', 'utf8');
  writeFileSync(files.workEmailHtml, workReport.emailHtml + '\n', 'utf8');
  writeFileSync(files.commitsCsv, commitsCsv, 'utf8');
  writeFileSync(files.cardVertical, verticalSvg, 'utf8');
  writeFileSync(files.cardHorizontal, horizontalSvg, 'utf8');
  writeFileSync(files.preview, previewHtml, 'utf8');
  writeFileSync(
    files.manifest,
    JSON.stringify(
      { context, formatted: brief, workReport, standupReport, execReport, releaseReport, perfReport, files },
      null,
      2
    ) + '\n',
    'utf8'
  );

  return { bundleDir, files };
}

export function publishToGitHub({
  mode = 'devlog_file',
  repoPath = process.cwd(),
  repo,
  tag,
  title,
  body,
  dryRun = true,
  ghBin = 'gh',
} = {}) {
  if (!body) throw new Error('publishToGitHub requires non-empty `body` content.');
  if (mode === 'devlog_file') {
    const devlogPath = resolve(repoPath, 'DEVLOG.md');
    const existing = existsSync(devlogPath) ? readFileSync(devlogPath, 'utf8') : '# DEVLOG\n\n';
    if (dryRun) {
      return { ok: true, dryRun: true, mode, target: devlogPath, preview: body.trim() };
    }
    writeFileSync(devlogPath, `${existing.trimEnd()}\n\n${body.trim()}\n`, 'utf8');
    return { ok: true, dryRun: false, mode, target: devlogPath };
  }
  if (mode === 'release') {
    const releaseTag = tag || `brief-${new Date().toISOString().slice(0, 10)}`;
    const releaseTitle = title || releaseTag;
    const args = ['release', 'create', releaseTag, '--title', releaseTitle, '--notes', body];
    if (repo) args.push('--repo', repo);
    if (dryRun) {
      return { ok: true, dryRun: true, mode, command: `${ghBin} ${args.join(' ')}`, tag: releaseTag, title: releaseTitle };
    }
    const stdout = execFileSync(ghBin, args, { cwd: repoPath, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return { ok: true, dryRun: false, mode, tag: releaseTag, url: stdout };
  }
  throw new Error(`Unsupported GitHub publish mode: ${mode}`);
}
