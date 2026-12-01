function pickBulletPoints(context) {
  if (context.highlights?.length > 0) return context.highlights;
  if (context.isMultiRepo && context.projects?.length > 0) {
    const picked = [];
    let round = 0;
    while (picked.length < 6) {
      let added = false;
      for (const proj of context.projects) {
        const commit = proj.commits?.[round];
        if (commit) {
          picked.push(`[${proj.shortName || proj.projectName}] ${commit.subject}`);
          added = true;
          if (picked.length >= 6) break;
        }
      }
      if (!added) break;
      round += 1;
    }
    if (picked.length > 0) return picked;
  }
  if (context.commits?.length > 0) {
    return context.commits.slice(0, 5).map((c) => c.subject);
  }
  return ['Completed milestone implementation and verification'];
}

function formatDateDot(isoString) {
  const d = isoString ? new Date(isoString) : new Date();
  return `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
}

function formatDateISO(isoString) {
  const d = isoString ? new Date(isoString) : new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function clampText(text, maxLen) {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen && [...clean].length <= maxLen) return clean;
  if (maxLen <= 1) return clean.slice(0, Math.max(0, maxLen));
  let out = '';
  for (const ch of clean) {
    const candidate = out + ch;
    if (candidate.length + 1 > maxLen || [...candidate].length + 1 > maxLen) break;
    out = candidate;
  }
  return `${out.trimEnd()}…`;
}

function fitMicroPost({ lead, body, tags, maxLen }) {
  const parts = [lead, body, tags].map((s) => String(s || '').trim()).filter(Boolean);
  const full = parts.join('\n\n');
  if (full.length <= maxLen && [...full].length <= maxLen) return full;
  const compact = parts.join(' ');
  if (compact.length <= maxLen && [...compact].length <= maxLen) return compact;
  return clampText(compact, maxLen);
}

function escapeYaml(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, ' ')
    .trim();
}

/**
 * Generate crisp, zero-anime executive engineering briefs across GitHub, LinkedIn,
 * Dev.to, X, Reddit, Bluesky, and executive Chinese summary.
 */
export function formatExecutiveBrief(context, options = {}) {
  const dateStr = formatDateDot(context.collectedAt);
  const dateIso = formatDateISO(context.collectedAt);
  const shortName = context.projectName.split('/').pop() || context.projectName;
  const isMultiRepo = Boolean(context.isMultiRepo && context.projects?.length > 0);
  const title = options.title || `${context.projectName} Engineering Brief (${dateStr})`;

  const points = pickBulletPoints(context);
  const pitfalls = context.pitfalls || [];
  const nextSteps = context.nextSteps || [];
  const { filesChanged = 0, insertions = 0, deletions = 0 } = context.stats || {};
  const statsLine =
    filesChanged > 0
      ? `${filesChanged} files changed (+${insertions} / -${deletions})`
      : `${points.length} deliverables completed`;
  const statsLineCN =
    filesChanged > 0
      ? `改动 ${filesChanged} 个文件（+${insertions} / -${deletions} 行）`
      : `完成 ${points.length} 项核心交付`;

  const repoNote = isMultiRepo
    ? ` across ${context.activeRepoCount ?? context.projects.length} active repositories`
    : '';

  // 1. GitHub (DEVLOG.md / Release Notes)
  const githubChangedLines = isMultiRepo
    ? [
        ...points.map((p) => `- ${p}`),
        '',
        '### Repositories',
        ...context.projects.flatMap((proj) => [
          `#### ${proj.shortName || proj.projectName} (\`${proj.branch || 'main'}\` · ${proj.stats?.filesChanged || 0} files, +${proj.stats?.insertions || 0}/-${proj.stats?.deletions || 0})`,
          ...(proj.commits || []).map((c) => `- ${c.subject}`),
        ]),
      ]
    : points.map((p) => `- ${p}`);

  const githubCommits = isMultiRepo
    ? context.projects.flatMap((proj) =>
        (proj.commits || []).length > 0
          ? [
              `#### ${proj.shortName || proj.projectName}`,
              ...proj.commits.map((c) => `- \`${c.sha}\` ${c.subject} (${c.date})`),
            ]
          : []
      )
    : (context.commits || []).map((c) => `- \`${c.sha}\` ${c.subject} (${c.date})`);

  const githubBody = [
    `## ${title}`,
    '',
    `> **Engineering Progress Brief** · Branch \`${context.branch || 'main'}\` · ${statsLine}`,
    '',
    '### Summary of Changes',
    ...githubChangedLines,
    ...(pitfalls.length > 0
      ? ['', '### Risks & Resolutions', ...pitfalls.map((p) => `- ${p}`)]
      : []),
    ...(nextSteps.length > 0
      ? ['', '### Next Actions', ...nextSteps.map((p) => `- [ ] ${p}`)]
      : []),
    ...(githubCommits.length > 0 ? ['', '### Commits', ...githubCommits] : []),
  ].join('\n');

  // 2. X (Twitter) <= 280 chars + Thread
  const xContent = fitMicroPost({
    lead: `${shortName} engineering brief (${statsLine}):`,
    body: points[0] || '',
    tags: '#BuildInPublic #OpenSource #Engineering',
    maxLen: 280,
  });
  const xThread = [
    `1/ ${xContent}`,
    `2/ Key deliverables:\n${points.slice(0, 3).map((p) => `• ${clampText(p, 72)}`).join('\n')}`,
    ...(pitfalls.length > 0 ? [`3/ Risks addressed: ${clampText(pitfalls[0], 210)}`] : []),
    `${pitfalls.length > 0 ? '4' : '3'}/ Next up: ${clampText(nextSteps[0] || 'Continue iteration and collect feedback.', 200)}`,
  ]
    .map((t) => clampText(t, 280))
    .join('\n\n---\n\n');
  const xIntentUrl = `https://x.com/intent/tweet?text=${encodeURIComponent(xContent)}`;

  // 3. Bluesky <= 300 chars
  const blueskyContent = fitMicroPost({
    lead: `${shortName} progress brief (${statsLine}):`,
    body: points.slice(0, 2).join(' · '),
    tags: '#BuildInPublic #OpenSource',
    maxLen: 300,
  });
  const blueskyIntentUrl = `https://bsky.app/intent/compose?text=${encodeURIComponent(blueskyContent)}`;

  // 4. LinkedIn (Executive Engineering Update)
  const linkedinTitle = `${shortName} Engineering Brief (${dateIso})`;
  const linkedinBody = [
    `Engineering progress update for ${shortName}${repoNote} (${statsLine}).`,
    '',
    'Key deliverables:',
    ...points.slice(0, 4).map((p) => `• ${p}`),
    ...(pitfalls.length > 0
      ? ['', 'Risks & lessons addressed:', ...pitfalls.slice(0, 2).map((p) => `• ${p}`)]
      : []),
    ...(nextSteps.length > 0
      ? ['', 'Next priorities:', ...nextSteps.slice(0, 2).map((p) => `• ${p}`)]
      : []),
    '',
    'Feedback and technical discussion are always welcome.',
    '',
    '#SoftwareEngineering #OpenSource #BuildInPublic #DeveloperTools',
  ].join('\n');

  // 5. Reddit (Showoff / Changelog)
  const redditTitle = clampText(`Engineering Brief: ${shortName} (${statsLine})`, 240);
  const redditBody = [
    `Daily engineering brief for **${shortName}**${repoNote} (${statsLine}).`,
    '',
    '### What Shipped',
    ...points.map((p) => `- ${p}`),
    ...(pitfalls.length > 0
      ? ['', '### Risks & Debugging Notes', ...pitfalls.map((p) => `- ${p}`)]
      : []),
    ...(nextSteps.length > 0
      ? ['', '### Next Milestones', ...nextSteps.map((p) => `- ${p}`)]
      : []),
    '',
    'Open to technical critique and edge-case reports.',
  ].join('\n');
  const redditSuggestedSubreddits = ['r/SideProject', 'r/programming', 'r/opensource'];
  const redditSubmitUrl = `https://www.reddit.com/submit?selftext=true&title=${encodeURIComponent(redditTitle)}&text=${encodeURIComponent(redditBody)}`;

  // 6. Dev.to (YAML Frontmatter + Markdown)
  const devtoTitle = `${shortName} Engineering Brief (${dateIso})`;
  const devtoTags = ['opensource', 'productivity', 'buildinpublic', 'devtools'];
  const devtoBody = [
    '---',
    `title: "${escapeYaml(devtoTitle)}"`,
    'published: false',
    `description: "${escapeYaml(`Engineering progress brief for ${shortName}: ${statsLine}`)}"`,
    `tags: ${devtoTags.join(', ')}`,
    '---',
    '',
    `Structured engineering brief for **${shortName}**${repoNote} (${statsLine}).`,
    '',
    '## Key Deliverables',
    ...points.map((p) => `- ${p}`),
    ...(pitfalls.length > 0
      ? ['', '## Risks & Resolutions', ...pitfalls.map((p) => `- ${p}`)]
      : []),
    ...(nextSteps.length > 0
      ? ['', '## Next Actions', ...nextSteps.map((p) => `- [ ] ${p}`)]
      : []),
    ...(githubCommits.length > 0 ? ['', '## Commits', ...githubCommits] : []),
  ].join('\n');

  return {
    meta: {
      title,
      dateStr,
      dateIso,
      projectName: context.projectName,
      statsLine,
      statsLineCN,
      edition: 'office',
      ...(isMultiRepo
        ? {
            isMultiRepo: true,
            activeRepoCount: context.activeRepoCount ?? context.projects.length,
            scannedRepoCount: context.scannedRepoCount ?? context.projects.length,
          }
        : {}),
    },
    platforms: {
      github: { platform: 'github', label: 'GitHub', title, content: githubBody },
      x: { platform: 'x', label: 'X (Twitter)', title: `${shortName} (${dateIso})`, content: xContent, thread: xThread, intentUrl: xIntentUrl },
      bluesky: { platform: 'bluesky', label: 'Bluesky', title: `${shortName} (${dateIso})`, content: blueskyContent, intentUrl: blueskyIntentUrl },
      linkedin: { platform: 'linkedin', label: 'LinkedIn', title: linkedinTitle, content: linkedinBody },
      reddit: { platform: 'reddit', label: 'Reddit', title: redditTitle, content: redditBody, suggestedSubreddits: redditSuggestedSubreddits, submitUrl: redditSubmitUrl },
      devto: { platform: 'devto', label: 'Dev.to', title: devtoTitle, tags: devtoTags, content: devtoBody },
    },
  };
}
