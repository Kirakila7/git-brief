import { createHmac } from 'node:crypto';
import { analyzeGitContext } from './analytics.js';

export const SUPPORTED_REPORT_TEMPLATES = [
  'daily',
  'weekly',
  'standup',
  'exec',
  'release',
  'perf',
];

export const SUPPORTED_REPORT_CHANNELS = [
  'qq_onebot',
  'feishu',
  'dingtalk',
  'wecom',
  'slack',
  'discord',
];

function formatDateCN(isoString) {
  const d = isoString ? new Date(isoString) : new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Official Feishu custom webhook HMAC-SHA256 signature (`timestamp\nsecret` as key).
 */
export function computeFeishuSignature(secret, timestampSec = Math.floor(Date.now() / 1000)) {
  const ts = String(timestampSec);
  const key = `${ts}\n${secret}`;
  const sign = createHmac('sha256', key).update('').digest('base64');
  return { timestamp: ts, sign };
}

/**
 * Official DingTalk custom webhook HMAC-SHA256 signature (`timestampMs\nsecret` signed by secret).
 */
export function computeDingtalkSignature(secret, timestampMs = Date.now()) {
  const ts = String(timestampMs);
  const sign = encodeURIComponent(
    createHmac('sha256', secret).update(`${ts}\n${secret}`).digest('base64')
  );
  return { timestamp: ts, sign };
}

export function linkifyTickets(text = '', ticketBaseUrl = '') {
  const raw = String(text || '');
  if (!ticketBaseUrl) return raw;
  const base = ticketBaseUrl.endsWith('/') ? ticketBaseUrl : `${ticketBaseUrl}/`;
  return raw.replace(/\b([A-Z]{2,10}-\d{1,6})\b/g, (m, id) => `[${id}](${base}${id})`);
}

/**
 * Group Conventional Commits into structured workplace performance buckets.
 */
export function categorizeCommits(commits = []) {
  const buckets = {
    feat: { label: '🚀 功能交付', enLabel: 'Features', items: [] },
    fix: { label: '🐞 缺陷修复', enLabel: 'Bug Fixes', items: [] },
    perf_refactor: { label: '⚡ 性能与重构', enLabel: 'Performance & Refactoring', items: [] },
    docs_test: { label: '🧪 测试与文档', enLabel: 'Tests & Documentation', items: [] },
    other: { label: '🔧 工程维护', enLabel: 'Maintenance & Chores', items: [] },
  };

  for (const c of commits || []) {
    const subj = String(c?.displaySubject || c?.subject || '').trim();
    if (!subj) continue;
    const bare = subj.replace(/^\[[^\]]+\]\s*/, '');
    if (/^feat(?:\([^)]+\))?!?:/i.test(bare)) buckets.feat.items.push(subj);
    else if (/^fix(?:\([^)]+\))?!?:/i.test(bare)) buckets.fix.items.push(subj);
    else if (/^(?:perf|refactor)(?:\([^)]+\))?!?:/i.test(bare)) buckets.perf_refactor.items.push(subj);
    else if (/^(?:docs|test)(?:\([^)]+\))?!?:/i.test(bare)) buckets.docs_test.items.push(subj);
    else buckets.other.items.push(subj);
  }

  return Object.entries(buckets)
    .filter(([, group]) => group.items.length > 0)
    .map(([id, group]) => ({ id, label: group.label, enLabel: group.enLabel, items: group.items }));
}

function pickItems(context) {
  if (context.highlights?.length > 0) return context.highlights;
  if (context.commits?.length > 0) {
    return context.commits
      .slice(0, 10)
      .map((c) => (context.isMultiRepo && c.project ? `[${c.project}] ${c.subject}` : c.subject));
  }
  return ['推进当前模块开发与联调验证'];
}

function buildMultiRepoPlainLines(projects) {
  const lines = [];
  for (const proj of projects) {
    const name = proj.shortName || proj.projectName;
    const projStats = proj.stats || {};
    const statTag =
      projStats.filesChanged > 0
        ? `（改动 ${projStats.filesChanged} 个文件，+${projStats.insertions || 0}/-${projStats.deletions || 0}）`
        : '';
    lines.push(`[${name}]${statTag}`);
    const commits = proj.commits || [];
    for (const c of commits.length > 0 ? commits : [{ subject: '推进阶段性开发与整理' }]) {
      lines.push(`- ${c.subject}`);
    }
  }
  return lines;
}

function buildMultiRepoMarkdownLines(projects, ticketBaseUrl = '') {
  const lines = [];
  for (const proj of projects) {
    const name = proj.shortName || proj.projectName;
    const projStats = proj.stats || {};
    const statTag =
      projStats.filesChanged > 0
        ? `（改动 ${projStats.filesChanged} 个文件，+${projStats.insertions || 0} / -${projStats.deletions || 0}）`
        : '';
    lines.push(`- **[${name}]**${statTag}`);
    const commits = proj.commits || [];
    for (const c of commits.length > 0 ? commits : [{ subject: '推进阶段性开发与整理' }]) {
      lines.push(`  - ${linkifyTickets(c.subject, ticketBaseUrl)}`);
    }
  }
  return lines;
}

function buildEmailHtml({ title, metaLines, sections, kpis = [] }) {
  const metaHtml = metaLines
    .map((m) => `<li style="margin:4px 0;color:#475569;font-size:13px;">${escapeHtml(m)}</li>`)
    .join('');

  const kpiRow =
    kpis.length > 0
      ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 16px;border-collapse:separate;border-spacing:8px 0;">
          <tr>
            ${kpis
              .map(
                (k) => `<td style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:10px 12px;text-align:center;">
                  <div style="font-size:11px;color:#64748B;text-transform:uppercase;letter-spacing:0.04em;">${escapeHtml(k.label)}</div>
                  <div style="font-size:18px;font-weight:700;color:#0F172A;margin-top:4px;">${escapeHtml(k.value)}</div>
                </td>`
              )
              .join('')}
          </tr>
        </table>`
      : '';

  const secHtml = sections
    .map(
      (s) => `
      <h3 style="margin:18px 0 8px;font-size:15px;color:#0F172A;border-left:4px solid #2563EB;padding-left:10px;">${escapeHtml(s.heading)}</h3>
      <ul style="margin:0;padding-left:20px;color:#1E293B;font-size:14px;line-height:1.65;">
        ${s.items.map((item) => `<li style="margin:4px 0;">${escapeHtml(item)}</li>`).join('')}
      </ul>`
    )
    .join('');

  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Inter',sans-serif;max-width:700px;margin:0 auto;padding:24px;background:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;">
  <h2 style="margin:0 0 12px;font-size:18px;color:#0F172A;">${escapeHtml(title)}</h2>
  ${kpiRow}
  <ul style="margin:0 0 16px;padding:12px 16px 12px 28px;background:#F8FAFC;border-radius:8px;">${metaHtml}</ul>
  ${secHtml}
  <p style="margin:20px 0 0;padding-top:12px;border-top:1px solid #E2E8F0;font-size:12px;color:#94A3B8;">Generated by git-brief · Zero-dependency engineering workspace</p>
</div>`;
}

/**
 * Generate structured daily, weekly, standup, exec, release, or perf (self-review)
 * work reports in plain text, Markdown, and Outlook/Gmail-ready Email HTML.
 */
export function formatWorkReport(
  context,
  { period = 'daily', template, title, ticketBaseUrl = '' } = {}
) {
  const resolvedTemplate = SUPPORTED_REPORT_TEMPLATES.includes(template)
    ? template
    : period === 'weekly'
      ? 'weekly'
      : 'daily';
  const isWeekly = resolvedTemplate === 'weekly' || period === 'weekly';
  const isStandup = resolvedTemplate === 'standup';
  const isExec = resolvedTemplate === 'exec';
  const isRelease = resolvedTemplate === 'release';
  const isPerf = resolvedTemplate === 'perf';

  const dateStr = formatDateCN(context.collectedAt);
  const shortName = context.projectName.split('/').pop() || context.projectName;
  const isMultiRepo = Boolean(context.isMultiRepo && context.projects?.length > 0);
  const hasExplicitHighlights = Boolean(context.highlights?.length > 0);
  const items = pickItems(context);
  const pitfalls = context.pitfalls || [];
  const nextSteps = context.nextSteps || [];
  const tickets = context.tickets || [];
  const categories = categorizeCommits(context.commits || []);
  const analytics = context.analytics || analyzeGitContext(context);
  const rangeLabel = context.rangeLabel || context.since || '24 hours ago';

  const authorScope = context.authorFilter
    ? `个人视角（${context.authorFilter}）`
    : (context.authorBreakdown || []).length > 1
      ? `团队汇总（${context.authorBreakdown.map((a) => `${a.author} ${a.commits}次`).join(' / ')}）`
      : '';

  const { filesChanged = 0, insertions = 0, deletions = 0 } = context.stats || {};
  const statsSummary = isExec
    ? `本周期完成 ${items.length} 项核心交付${tickets.length > 0 ? `，覆盖 ${tickets.length} 个关联需求单` : ''}`
    : isMultiRepo
      ? filesChanged > 0
        ? `活跃 ${context.projects.length} 个项目，改动 ${filesChanged} 个文件（+${insertions} / -${deletions} 行）`
        : `活跃 ${context.projects.length} 个项目，共完成 ${items.length} 项工作`
      : filesChanged > 0
        ? `改动 ${filesChanged} 个文件（+${insertions} / -${deletions} 行）`
        : `共完成 ${items.length} 项工作`;

  const ticketMd =
    tickets.length > 0
      ? tickets.map((t) => linkifyTickets(t, ticketBaseUrl)).join(' · ')
      : '';

  const hotspotsText =
    analytics.hotspots.length > 0
      ? analytics.hotspots.slice(0, 4).map((h) => `${h.module} (${h.files})`).join(', ')
      : '';

  const baseKpis = [
    { label: 'Commits', value: String(analytics.totalCommits) },
    { label: 'Files', value: String(filesChanged) },
    { label: 'Lines +/-', value: `+${insertions}/-${deletions}` },
    { label: 'Tickets', value: String(tickets.length) },
  ];

  // 1. 30-second Standup Template
  if (isStandup) {
    const reportTitle = title || `【站会同步 ${dateStr}】${shortName}`;
    const done = items.slice(0, 3);
    const next = nextSteps.length > 0 ? nextSteps.slice(0, 3) : ['继续推进当前迭代任务'];
    const blockers = pitfalls.length > 0 ? pitfalls.slice(0, 2) : ['暂无阻塞'];

    const qqText = [
      reportTitle,
      ...(authorScope ? [`范围：${authorScope}`] : []),
      ...(tickets.length > 0 ? [`关联工单：${tickets.join(', ')}`] : []),
      '',
      '昨天完成：',
      ...done.map((i) => `- ${i}`),
      '',
      '今天计划：',
      ...next.map((n) => `- ${n}`),
      '',
      '卡点 / 需协调：',
      ...blockers.map((b) => `- ${b}`),
    ].join('\n');

    const markdown = [
      `### ${reportTitle}`,
      ...(authorScope ? [`- **范围**：${authorScope}`] : []),
      ...(ticketMd ? [`- **关联工单**：${ticketMd}`] : []),
      '',
      '#### 昨日完成',
      ...done.map((i) => `- ${linkifyTickets(i, ticketBaseUrl)}`),
      '',
      '#### 今日计划',
      ...next.map((n) => `- [ ] ${linkifyTickets(n, ticketBaseUrl)}`),
      '',
      '#### 卡点 / 需协调',
      ...blockers.map((b) => `- ${linkifyTickets(b, ticketBaseUrl)}`),
    ].join('\n');

    return {
      period: 'daily',
      template: 'standup',
      dateStr,
      title: reportTitle,
      statsSummary,
      tickets,
      authorScope,
      categories,
      qqText,
      markdown,
      emailHtml: buildEmailHtml({
        title: reportTitle,
        kpis: baseKpis,
        metaLines: [
          `项目：${context.projectName}`,
          ...(authorScope ? [`范围：${authorScope}`] : []),
          ...(tickets.length ? [`关联工单：${tickets.join(', ')}`] : []),
        ],
        sections: [
          { heading: '昨日完成', items: done },
          { heading: '今日计划', items: next },
          { heading: '卡点 / 需协调', items: blockers },
        ],
      }),
    };
  }

  // 2. Executive / PM Template
  if (isExec) {
    const reportTitle = title || `【项目进展简报 ${dateStr}】${shortName}`;
    const risks = pitfalls.length > 0 ? pitfalls : ['当前无重大延期或阻塞风险'];
    const next = nextSteps.length > 0 ? nextSteps : ['按既定里程碑推进下一阶段验收'];

    const qqText = [
      reportTitle,
      `项目：${context.projectName} · 周期：${rangeLabel}`,
      `摘要：${statsSummary}`,
      ...(authorScope ? [`视角：${authorScope}`] : []),
      ...(tickets.length > 0 ? [`关联需求单：${tickets.join(', ')}`] : []),
      '',
      '一、核心业务与交付成果',
      ...items.map((i, idx) => `${idx + 1}. ${i}`),
      '',
      '二、风险与待协调事项',
      ...risks.map((r, idx) => `${idx + 1}. ${r}`),
      '',
      '三、下一阶段里程碑',
      ...next.map((n, idx) => `${idx + 1}. ${n}`),
    ].join('\n');

    const markdown = [
      `### ${reportTitle}`,
      `- **项目**：\`${context.projectName}\` · **周期**：${rangeLabel}`,
      `- **执行摘要**：${statsSummary}`,
      ...(authorScope ? [`- **统计范围**：${authorScope}`] : []),
      ...(ticketMd ? [`- **关联需求单**：${ticketMd}`] : []),
      ...(hotspotsText ? [`- **核心改动模块**：${hotspotsText}`] : []),
      '',
      '#### 核心业务与交付成果',
      ...items.map((i) => `- ${linkifyTickets(i, ticketBaseUrl)}`),
      '',
      '#### 风险与待协调事项',
      ...risks.map((r) => `- ${linkifyTickets(r, ticketBaseUrl)}`),
      '',
      '#### 下一阶段里程碑',
      ...next.map((n) => `- [ ] ${linkifyTickets(n, ticketBaseUrl)}`),
    ].join('\n');

    return {
      period: isWeekly ? 'weekly' : 'daily',
      template: 'exec',
      dateStr,
      title: reportTitle,
      statsSummary,
      tickets,
      authorScope,
      categories,
      qqText,
      markdown,
      emailHtml: buildEmailHtml({
        title: reportTitle,
        kpis: baseKpis,
        metaLines: [
          `项目：${context.projectName} · 周期：${rangeLabel}`,
          `执行摘要：${statsSummary}`,
          ...(tickets.length ? [`关联需求单：${tickets.join(', ')}`] : []),
        ],
        sections: [
          { heading: '核心业务与交付成果', items },
          { heading: '风险与待协调事项', items: risks },
          { heading: '下一阶段里程碑', items: next },
        ],
      }),
    };
  }

  // 3. Release Notes / Changelog Template (Keep a Changelog style)
  if (isRelease) {
    const rangeTag = context.lastTag ? `${context.lastTag}..HEAD` : rangeLabel;
    const reportTitle = title || `Release Notes · ${shortName} (${dateStr})`;
    const breaking = analytics.breakingChanges || [];
    const contributors = (context.authorBreakdown || []).map((a) => `${a.author} (${a.commits})`);

    const mdSections = [];
    const plainSections = [];
    const emailSections = [];

    if (breaking.length > 0) {
      mdSections.push('#### ⚠️ Breaking Changes', ...breaking.map((b) => `- ${linkifyTickets(b.subject, ticketBaseUrl)}`), '');
      plainSections.push('Breaking Changes:', ...breaking.map((b) => `- ${b.subject}`), '');
      emailSections.push({ heading: 'Breaking Changes', items: breaking.map((b) => b.subject) });
    }

    if (categories.length > 0) {
      for (const group of categories) {
        mdSections.push(`#### ${group.enLabel}`, ...group.items.map((s) => `- ${linkifyTickets(s, ticketBaseUrl)}`), '');
        plainSections.push(`${group.enLabel}:`, ...group.items.map((s) => `- ${s}`), '');
        emailSections.push({ heading: group.enLabel, items: group.items });
      }
    } else {
      mdSections.push('#### Highlights', ...items.map((s) => `- ${linkifyTickets(s, ticketBaseUrl)}`), '');
      plainSections.push('Highlights:', ...items.map((s) => `- ${s}`), '');
      emailSections.push({ heading: 'Highlights', items });
    }

    if (contributors.length > 0) {
      mdSections.push('#### Contributors', `- ${contributors.join(', ')}`);
      plainSections.push(`Contributors: ${contributors.join(', ')}`);
      emailSections.push({ heading: 'Contributors', items: [contributors.join(', ')] });
    }

    const markdown = [
      `### ${reportTitle}`,
      `- **Repository**: \`${context.projectName}\` (\`${context.branch || 'main'}\`)`,
      `- **Range**: \`${rangeTag}\` · ${analytics.summaryLine}`,
      ...(ticketMd ? [`- **Tickets / PRs**: ${ticketMd}`] : []),
      '',
      ...mdSections,
    ]
      .join('\n')
      .trim();

    const qqText = [
      reportTitle,
      `Repository: ${context.projectName} (${rangeTag})`,
      `Summary: ${analytics.summaryLine}`,
      ...(tickets.length ? [`Tickets: ${tickets.join(', ')}`] : []),
      '',
      ...plainSections,
    ]
      .join('\n')
      .trim();

    return {
      period: 'weekly',
      template: 'release',
      dateStr,
      title: reportTitle,
      statsSummary: analytics.summaryLine,
      tickets,
      authorScope,
      categories,
      qqText,
      markdown,
      emailHtml: buildEmailHtml({
        title: reportTitle,
        kpis: baseKpis,
        metaLines: [
          `Repository: ${context.projectName} (${rangeTag})`,
          `Summary: ${analytics.summaryLine}`,
          ...(tickets.length ? [`Tickets: ${tickets.join(', ')}`] : []),
        ],
        sections: emailSections,
      }),
    };
  }

  // 4. Performance Self-Review / OKR Evidence Template
  if (isPerf) {
    const reportTitle = title || `【周期绩效自评与 OKR 举证 ${dateStr}】${shortName}`;
    const featGroup = categories.find((c) => c.id === 'feat')?.items || [];
    const fixGroup = categories.find((c) => c.id === 'fix')?.items || [];
    const qualityGroup = [
      ...(categories.find((c) => c.id === 'perf_refactor')?.items || []),
      ...(categories.find((c) => c.id === 'docs_test')?.items || []),
    ];

    const deliveryItems =
      hasExplicitHighlights
        ? context.highlights
        : featGroup.length > 0
          ? featGroup.slice(0, 8)
          : items.slice(0, 8);
    const stabilityItems =
      [...fixGroup.slice(0, 5), ...qualityGroup.slice(0, 5), ...pitfalls.slice(0, 3)].length > 0
        ? [...fixGroup.slice(0, 5), ...qualityGroup.slice(0, 5), ...pitfalls.slice(0, 3)]
        : ['持续保障核心链路稳定性与代码可维护性'];
    const evidenceItems = [
      `统计周期：${rangeLabel}，活跃开发 ${analytics.activeDays || 1} 天，共提交 ${analytics.totalCommits} 次`,
      `代码产出：改动 ${filesChanged} 个文件（+${insertions} / -${deletions} 行，净变更 ${analytics.netLines >= 0 ? '+' : ''}${analytics.netLines} 行）`,
      ...(tickets.length > 0 ? [`覆盖需求 / 工单（${tickets.length} 项）：${tickets.join(', ')}`] : []),
      ...(hotspotsText ? [`核心负责模块：${hotspotsText}`] : []),
      ...(isMultiRepo ? [`跨仓库协同：覆盖 ${context.projects.length} 个活跃仓库`] : []),
    ];
    const nextPlan = nextSteps.length > 0 ? nextSteps : ['深化核心模块自动化测试与性能基线建设'];

    const markdown = [
      `### ${reportTitle}`,
      `- **评估对象 / 范围**：${authorScope || context.projectName}`,
      `- **周期与指标**：${rangeLabel} · ${statsSummary}`,
      ...(ticketMd ? [`- **关联需求与工单**：${ticketMd}`] : []),
      '',
      '#### 一、核心业务与功能交付（OKR Key Results）',
      ...deliveryItems.map((i) => `- ${linkifyTickets(i, ticketBaseUrl)}`),
      '',
      '#### 二、技术攻坚、缺陷修复与工程质量',
      ...stabilityItems.map((i) => `- ${linkifyTickets(i, ticketBaseUrl)}`),
      '',
      '#### 三、量化代码与工程举证',
      ...evidenceItems.map((i) => `- ${linkifyTickets(i, ticketBaseUrl)}`),
      '',
      '#### 四、下周期成长与改进重点',
      ...nextPlan.map((n) => `- [ ] ${linkifyTickets(n, ticketBaseUrl)}`),
    ].join('\n');

    const qqText = [
      reportTitle,
      `范围：${authorScope || context.projectName}`,
      `周期：${rangeLabel}`,
      '',
      '一、核心业务与功能交付',
      ...deliveryItems.map((i, idx) => `${idx + 1}. ${i}`),
      '',
      '二、技术攻坚与工程质量',
      ...stabilityItems.map((i, idx) => `${idx + 1}. ${i}`),
      '',
      '三、量化代码与工程举证',
      ...evidenceItems.map((i) => `- ${i}`),
      '',
      '四、下周期改进重点',
      ...nextPlan.map((n, idx) => `${idx + 1}. ${n}`),
    ].join('\n');

    return {
      period: 'weekly',
      template: 'perf',
      dateStr,
      title: reportTitle,
      statsSummary,
      tickets,
      authorScope,
      categories,
      qqText,
      markdown,
      emailHtml: buildEmailHtml({
        title: reportTitle,
        kpis: baseKpis,
        metaLines: [
          `范围：${authorScope || context.projectName}`,
          `统计周期：${rangeLabel}`,
          ...(tickets.length ? [`覆盖工单：${tickets.join(', ')}`] : []),
        ],
        sections: [
          { heading: '一、核心业务与功能交付', items: deliveryItems },
          { heading: '二、技术攻坚与工程质量', items: stabilityItems },
          { heading: '三、量化代码与工程举证', items: evidenceItems },
          { heading: '四、下周期改进重点', items: nextPlan },
        ],
      }),
    };
  }

  // 5. Daily / Weekly Engineering Report (with Conventional Commit categorization, hotspots & ticket links)
  const periodLabel = isWeekly ? '周报' : '日报';
  const doneLabel = isWeekly ? '本周完成' : '今日完成';
  const nextLabel = isWeekly ? '下周计划' : '明日计划';
  const reportTitle = title || `【工作${periodLabel} ${dateStr}】${shortName}`;
  const projectNames = isMultiRepo
    ? context.projects.map((p) => p.shortName || p.projectName)
    : [];

  const qqDoneLines = isMultiRepo
    ? hasExplicitHighlights
      ? [
          ...context.highlights.map((item, idx) => `${idx + 1}. ${item}`),
          '',
          '各项目进展：',
          ...buildMultiRepoPlainLines(context.projects),
        ]
      : buildMultiRepoPlainLines(context.projects)
    : items.map((item, idx) => `${idx + 1}. ${item}`);

  const mdDoneLines = isMultiRepo
    ? hasExplicitHighlights
      ? [
          ...context.highlights.map((item) => `- ${linkifyTickets(item, ticketBaseUrl)}`),
          '',
          '##### 各项目进展',
          ...buildMultiRepoMarkdownLines(context.projects, ticketBaseUrl),
        ]
      : buildMultiRepoMarkdownLines(context.projects, ticketBaseUrl)
    : items.map((item) => `- ${linkifyTickets(item, ticketBaseUrl)}`);

  const categoryMdLines =
    categories.length > 0 && (isWeekly || (!hasExplicitHighlights && categories.length > 1))
      ? [
          '',
          '#### 变更类型归类（绩效复盘维度）',
          ...categories.map(
            (g) =>
              `- **${g.label}**（${g.items.length} 项）：${g.items
                .slice(0, 3)
                .map((s) => linkifyTickets(s, ticketBaseUrl))
                .join('；')}`
          ),
        ]
      : [];

  const qqText = [
    reportTitle,
    isMultiRepo
      ? `项目：${context.projectName}（活跃仓库：${projectNames.join('、')}）`
      : `项目：${context.projectName}（分支 ${context.branch || 'main'}）`,
    `概览：${statsSummary}`,
    ...(authorScope ? [`范围：${authorScope}`] : []),
    ...(tickets.length > 0 ? [`关联工单：${tickets.join(', ')}`] : []),
    ...(hotspotsText ? [`热点模块：${hotspotsText}`] : []),
    '',
    `一、${doneLabel}`,
    ...qqDoneLines,
    ...(pitfalls.length > 0
      ? ['', '二、风险与卡点', ...pitfalls.map((p, idx) => `${idx + 1}. ${p}`)]
      : []),
    ...(nextSteps.length > 0
      ? [
          '',
          `${pitfalls.length > 0 ? '三' : '二'}、${nextLabel}`,
          ...nextSteps.map((n, idx) => `${idx + 1}. ${n}`),
        ]
      : []),
  ].join('\n');

  const markdown = [
    `### ${reportTitle}`,
    isMultiRepo
      ? `- **项目**：\`${context.projectName}\`（${projectNames.map((n) => `\`${n}\``).join('、')}）`
      : `- **项目**：\`${context.projectName}\` (\`${context.branch || 'main'}\`)`,
    `- **产出概览**：${statsSummary}`,
    ...(authorScope ? [`- **统计范围**：${authorScope}`] : []),
    ...(ticketMd ? [`- **关联工单**：${ticketMd}`] : []),
    ...(hotspotsText ? [`- **核心模块**：${hotspotsText}`] : []),
    '',
    `#### ${doneLabel}`,
    ...mdDoneLines,
    ...categoryMdLines,
    ...(pitfalls.length > 0
      ? ['', '#### 风险与卡点', ...pitfalls.map((p) => `- ${linkifyTickets(p, ticketBaseUrl)}`)]
      : []),
    ...(nextSteps.length > 0
      ? ['', `#### ${nextLabel}`, ...nextSteps.map((n) => `- [ ] ${linkifyTickets(n, ticketBaseUrl)}`)]
      : []),
  ].join('\n');

  return {
    period: isWeekly ? 'weekly' : 'daily',
    template: resolvedTemplate,
    dateStr,
    title: reportTitle,
    statsSummary,
    tickets,
    authorScope,
    categories,
    qqText,
    markdown,
    emailHtml: buildEmailHtml({
      title: reportTitle,
      kpis: baseKpis,
      metaLines: [
        `项目：${context.projectName} (${context.branch || 'main'})`,
        `产出概览：${statsSummary}`,
        ...(authorScope ? [`统计范围：${authorScope}`] : []),
        ...(tickets.length ? [`关联工单：${tickets.join(', ')}`] : []),
      ],
      sections: [
        { heading: doneLabel, items },
        ...(pitfalls.length > 0 ? [{ heading: '风险与卡点', items: pitfalls }] : []),
        ...(nextSteps.length > 0 ? [{ heading: nextLabel, items: nextSteps }] : []),
      ],
    }),
  };
}

/**
 * Build channel-specific HTTP request payload.
 * Supports Feishu Interactive Cards + HMAC-SHA256 signing, DingTalk HMAC-SHA256 signing,
 * Slack Block Kit, WeCom, Discord, and QQ OneBot v11.
 */
export function buildReportWebhookRequest({
  channel = 'qq_onebot',
  endpoint,
  token,
  secret,
  groupId,
  userId,
  report,
  plainWebhook = false,
  timestamp,
}) {
  if (!SUPPORTED_REPORT_CHANNELS.includes(channel)) {
    throw new Error(
      `Unsupported channel "${channel}". Supported: ${SUPPORTED_REPORT_CHANNELS.join(', ')}`
    );
  }
  if (!report) throw new Error('Missing report object.');

  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  if (channel === 'qq_onebot') {
    const base = (endpoint || 'http://127.0.0.1:3000').replace(/\/+$/, '');
    const isPrivate = !groupId && Boolean(userId);
    const url = isPrivate ? `${base}/send_private_msg` : `${base}/send_group_msg`;
    const body = isPrivate
      ? { user_id: Number(userId) || userId, message: report.qqText }
      : { group_id: Number(groupId) || groupId || 0, message: report.qqText };
    return { channel, url, method: 'POST', headers, body };
  }

  let url = endpoint || '';
  if (channel === 'feishu') {
    const authFields = secret
      ? computeFeishuSignature(secret, timestamp ?? Math.floor(Date.now() / 1000))
      : {};
    if (plainWebhook) {
      return {
        channel,
        url,
        method: 'POST',
        headers,
        body: { ...authFields, msg_type: 'text', content: { text: report.qqText } },
      };
    }
    const cardBodyMd = String(report.markdown || report.qqText || '')
      .replace(/^###\s+[^\n]+\n?/, '')
      .trim();
    return {
      channel,
      url,
      method: 'POST',
      headers,
      body: {
        ...authFields,
        msg_type: 'interactive',
        card: {
          config: { wide_screen_mode: true },
          header: {
            template: 'blue',
            title: { tag: 'plain_text', content: report.title || 'git-brief 工作简报' },
          },
          elements: [
            { tag: 'markdown', content: cardBodyMd },
            { tag: 'hr' },
            {
              tag: 'note',
              elements: [
                {
                  tag: 'plain_text',
                  content: `git-brief · ${report.dateStr || ''}${report.authorScope ? ` · ${report.authorScope}` : ''}`,
                },
              ],
            },
          ],
        },
      },
    };
  }

  if (channel === 'dingtalk') {
    if (secret && url) {
      const sig = computeDingtalkSignature(secret, timestamp ?? Date.now());
      const sep = url.includes('?') ? '&' : '?';
      url = `${url}${sep}timestamp=${sig.timestamp}&sign=${sig.sign}`;
    }
    return {
      channel,
      url,
      method: 'POST',
      headers,
      signed: Boolean(secret),
      body: {
        msgtype: 'markdown',
        markdown: { title: report.title, text: report.markdown },
      },
    };
  }

  if (channel === 'wecom') {
    return {
      channel,
      url,
      method: 'POST',
      headers,
      body: {
        msgtype: 'markdown',
        markdown: { content: report.markdown },
      },
    };
  }

  if (channel === 'slack') {
    if (plainWebhook) {
      return { channel, url, method: 'POST', headers, body: { text: report.qqText } };
    }
    const slackMrkdwn = String(report.markdown || report.qqText || '')
      .replace(/^###\s+[^\n]+\n?/, '')
      .replace(/^####\s+(.+)$/gm, '*$1*')
      .replace(/\*\*(.+?)\*\*/g, '*$1*')
      .trim()
      .slice(0, 2900);
    return {
      channel,
      url,
      method: 'POST',
      headers,
      body: {
        text: report.qqText,
        blocks: [
          {
            type: 'header',
            text: { type: 'plain_text', text: String(report.title || 'git-brief Report').slice(0, 150) },
          },
          {
            type: 'section',
            text: { type: 'mrkdwn', text: slackMrkdwn },
          },
          {
            type: 'context',
            elements: [
              {
                type: 'mrkdwn',
                text: `Generated by *git-brief* · ${report.dateStr || ''}${report.authorScope ? ` · ${report.authorScope}` : ''}`,
              },
            ],
          },
        ],
      },
    };
  }

  // discord
  return {
    channel,
    url,
    method: 'POST',
    headers,
    body: { content: report.markdown.slice(0, 1950) },
  };
}

export async function sendWorkReport({
  channel = 'qq_onebot',
  endpoint,
  token,
  secret,
  groupId,
  userId,
  report,
  plainWebhook = false,
  dryRun = true,
  fetchImpl = globalThis.fetch,
} = {}) {
  const req = buildReportWebhookRequest({
    channel,
    endpoint,
    token,
    secret,
    groupId,
    userId,
    report,
    plainWebhook,
  });

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      channel,
      signed: Boolean(secret),
      url: req.url,
      body: req.body,
    };
  }

  if (!req.url) throw new Error(`Endpoint URL is required when sending to "${channel}".`);
  if (channel === 'qq_onebot' && !groupId && !userId) {
    throw new Error('qq_onebot requires either `groupId` or `userId` when dryRun=false.');
  }

  const res = await fetchImpl(req.url, {
    method: req.method,
    headers: req.headers,
    body: JSON.stringify(req.body),
  });
  const responseText = await res.text();
  return {
    ok: res.ok,
    dryRun: false,
    channel,
    signed: Boolean(secret),
    status: res.status,
    url: req.url,
    response: responseText.slice(0, 500),
  };
}
