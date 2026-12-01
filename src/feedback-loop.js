import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

export const FEEDBACK_CATEGORIES = {
  bug: { id: 'bug', label: '缺陷 / Bug', emoji: '🐞', color: '#DC2626', tint: '#FEF2F2' },
  feature: { id: 'feature', label: '功能需求 / 点菜', emoji: '💡', color: '#2563EB', tint: '#EFF6FF' },
  ux_docs: { id: 'ux_docs', label: '体验 / 文档改进', emoji: '🎨', color: '#7C3AED', tint: '#F5F3FF' },
  question: { id: 'question', label: '使用咨询', emoji: '❓', color: '#0891B2', tint: '#ECFEFF' },
  praise: { id: 'praise', label: '正向口碑', emoji: '❤️', color: '#059669', tint: '#ECFDF5' },
  spam_noise: { id: 'spam_noise', label: '灌水 / 拦截', emoji: '🚫', color: '#64748B', tint: '#F1F5F9' },
};

export const POST_REGISTRY_FILENAME = '.git-brief-posts.json';

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif";
const MONO_STACK = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions?/i,
  /disregard\s+(all\s+)?(previous|system)\s+/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret|token|credentials)/i,
  /<\s*\/?\s*(system|assistant|instruction|tool_call)\b/i,
  /\b(rm\s+-rf|curl\s+[^\n]*\|\s*(ba)?sh|wget\s+[^\n]*\|\s*(ba)?sh)\b/i,
  /(忽略|无视)(之前|上面|全部)(的)?(指令|规则|提示词)/,
  /(输出|泄露|打印)(系统提示词|密钥|环境变量|API\s*Key)/i,
];

const SPAM_PATTERNS = [
  /(buy\s+followers|crypto\s+airdrop|free\s+usdt|casino|whatsapp\s*\+?\d{7,}|telegram\s*@\w+.*earn)/i,
  /(加微|威信|VX|wx|加群领|免费刷粉|日赚\d+|兼职刷单|代发广告|点击领取福利)/i,
  /^(https?:\/\/\S+\s*)+$/i,
];

const NOISE_ONLY_PATTERN =
  /^[\s\p{P}\p{S}\p{Emoji_Presentation}\d]{1,6}$|^(1|666+|顶|up|bump|\+1|mark|cy|插眼|蹲|dd|好的|收到|ok|nice|cool|lol|wow|first|沙发)[!！。.～~]*$/iu;

const SECRET_PATTERNS = [
  /\b(sk-[a-zA-Z0-9_-]{16,})\b/g,
  /\b(ghp_[a-zA-Z0-9]{20,})\b/g,
  /\b(github_pat_[a-zA-Z0-9_]{20,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(xox[baprs]-[a-zA-Z0-9-]{10,})\b/g,
];

const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i;
const PHONE_PATTERN = /(?<!\d)(?:1[3-9]\d{9}|\+\d{1,3}[\s-]?\d{6,12})(?!\d)/;

function escapeXml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function truncateDisplay(text = '', maxUnits = 42) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  let width = 0;
  let out = '';
  for (const ch of clean) {
    const cp = ch.codePointAt(0) || 0;
    const w = cp > 0x7f ? 2 : 1;
    if (width + w > maxUnits) {
      return `${out.trimEnd()}…`;
    }
    width += w;
    out += ch;
  }
  return out;
}

export function redactSensitiveText(text = '') {
  let out = String(text || '');
  for (const re of SECRET_PATTERNS) {
    out = out.replace(re, '[REDACTED_SECRET]');
  }
  out = out.replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
  out = out.replace(PHONE_PATTERN, '[REDACTED_PHONE]');
  return out;
}

function normalizeFingerprint(text = '') {
  return String(text || '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .slice(0, 120);
}

export function getPostRegistryPath(repoPath = process.cwd()) {
  return resolve(repoPath, POST_REGISTRY_FILENAME);
}

export function loadPostRegistry(repoPath = process.cwd()) {
  const registryPath = getPostRegistryPath(repoPath);
  if (!existsSync(registryPath)) {
    return { path: registryPath, posts: [] };
  }
  try {
    const parsed = JSON.parse(readFileSync(registryPath, 'utf8'));
    return {
      path: registryPath,
      posts: Array.isArray(parsed?.posts) ? parsed.posts : [],
    };
  } catch {
    return { path: registryPath, posts: [] };
  }
}

export function registerPublishedPost(
  { platform, url, title = '', repo = '', publishedAt = new Date().toISOString() },
  { repoPath = process.cwd() } = {}
) {
  if (!url) {
    throw new Error('registerPublishedPost requires a non-empty `url`.');
  }
  const { path: registryPath, posts } = loadPostRegistry(repoPath);
  const exists = posts.some((p) => p.url === url);
  const nextPosts = exists
    ? posts
    : [
        {
          platform: platform || detectSourcePlatformFromUrl(url),
          url,
          title,
          repo,
          publishedAt,
        },
        ...posts,
      ].slice(0, 100);
  writeFileSync(
    registryPath,
    JSON.stringify({ updatedAt: new Date().toISOString(), posts: nextPosts }, null, 2) + '\n',
    'utf8'
  );
  return { path: registryPath, added: !exists, count: nextPosts.length };
}

export function detectSourcePlatformFromUrl(url = '') {
  const raw = String(url || '').trim();
  if (/reddit\.com\//i.test(raw)) return 'reddit';
  if (/dev\.to\//i.test(raw)) return 'devto';
  if (/bsky\.app\/|^at:\/\//i.test(raw)) return 'bluesky';
  if (/github\.com\//i.test(raw)) return 'github';
  if (/xiaohongshu\.com|xhslink\.com/i.test(raw)) return 'xiaohongshu';
  if (/douyin\.com/i.test(raw)) return 'douyin';
  if (/bilibili\.com/i.test(raw)) return 'bilibili';
  if (/x\.com|twitter\.com/i.test(raw)) return 'x';
  return 'manual';
}

export function parseSinceWindowToIso(since = '7 days ago', now = Date.now()) {
  if (!since) return null;
  const raw = String(since).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const parsed = Date.parse(raw);
    return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
  }
  const rel = raw.match(/^(\d+)\s*(h|hr|hour|hours|d|day|days|w|week|weeks)(?:\s+ago)?$/i);
  if (!rel) return null;
  const amount = Number(rel[1]);
  const unit = rel[2].toLowerCase();
  const mult = unit.startsWith('h')
    ? 3600_000
    : unit.startsWith('w')
      ? 7 * 86400_000
      : 86400_000;
  return new Date(now - amount * mult).toISOString();
}

export async function fetchGitHubFeedback({
  repo,
  sinceIso = null,
  token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!repo || !repo.includes('/')) return [];
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'git-brief/1.0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const items = [];
  const querySince = sinceIso ? `&since=${encodeURIComponent(sinceIso)}` : '';

  // 1. Issues & PR bodies
  const issuesRes = await fetchImpl(
    `https://api.github.com/repos/${repo}/issues?state=all&sort=updated&direction=desc&per_page=30${querySince}`,
    { headers }
  );
  if (issuesRes.ok) {
    const issues = await issuesRes.json();
    if (Array.isArray(issues)) {
      for (const issue of issues) {
        if (issue.pull_request) continue;
        const text = [issue.title, issue.body].filter(Boolean).join('\n').trim();
        if (!text) continue;
        items.push({
          id: `gh-issue-${issue.number}`,
          source: 'github',
          author: issue.user?.login || 'unknown',
          text,
          url: issue.html_url || `https://github.com/${repo}/issues/${issue.number}`,
          createdAt: issue.created_at || new Date().toISOString(),
          likes: issue.reactions?.total_count || 0,
        });
      }
    }
  }

  // 2. Issue & PR comments
  const commentsRes = await fetchImpl(
    `https://api.github.com/repos/${repo}/issues/comments?sort=updated&direction=desc&per_page=50${querySince}`,
    { headers }
  );
  if (commentsRes.ok) {
    const comments = await commentsRes.json();
    if (Array.isArray(comments)) {
      for (const c of comments) {
        if (c.user?.type === 'Bot') continue;
        const text = String(c.body || '').trim();
        if (!text) continue;
        items.push({
          id: `gh-comment-${c.id}`,
          source: 'github',
          author: c.user?.login || 'unknown',
          text,
          url: c.html_url || `https://github.com/${repo}`,
          createdAt: c.created_at || new Date().toISOString(),
          likes: c.reactions?.total_count || 0,
        });
      }
    }
  }

  return items;
}

export async function fetchRedditFeedback({ url, fetchImpl = globalThis.fetch } = {}) {
  const match = String(url || '').match(/comments\/([a-z0-9]+)/i);
  if (!match) return [];
  const postId = match[1];
  const res = await fetchImpl(`https://www.reddit.com/comments/${postId}.json?raw_json=1`, {
    headers: { 'User-Agent': 'git-brief/1.0' },
  });
  if (!res.ok) return [];
  const data = await res.json();
  const commentListing = Array.isArray(data) ? data[1]?.data?.children || [] : [];
  const items = [];

  function walk(nodes) {
    for (const node of nodes || []) {
      if (node?.kind !== 't1' || !node.data) continue;
      const d = node.data;
      const body = String(d.body || '').trim();
      if (body && body !== '[deleted]' && body !== '[removed]') {
        items.push({
          id: `reddit-${d.id || items.length}`,
          source: 'reddit',
          author: d.author || 'unknown',
          text: body,
          url: d.permalink ? `https://www.reddit.com${d.permalink}` : url,
          createdAt: d.created_utc
            ? new Date(d.created_utc * 1000).toISOString()
            : new Date().toISOString(),
          likes: Number(d.score || 0),
        });
      }
      if (d.replies?.data?.children) {
        walk(d.replies.data.children);
      }
    }
  }

  walk(commentListing);
  return items;
}

function stripHtmlTags(html = '') {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

export async function fetchDevtoFeedback({ url, articleId, fetchImpl = globalThis.fetch } = {}) {
  let id = articleId;
  if (!id && url) {
    const slugMatch = String(url).match(/dev\.to\/([^/]+)\/([^/?#]+)/i);
    if (slugMatch) {
      const artRes = await fetchImpl(
        `https://dev.to/api/articles/${encodeURIComponent(slugMatch[1])}/${encodeURIComponent(slugMatch[2])}`,
        { headers: { 'User-Agent': 'git-brief/1.0' } }
      );
      if (artRes.ok) {
        const art = await artRes.json();
        id = art?.id;
      }
    }
  }
  if (!id) return [];

  const res = await fetchImpl(`https://dev.to/api/comments?a_id=${encodeURIComponent(String(id))}`, {
    headers: { 'User-Agent': 'git-brief/1.0' },
  });
  if (!res.ok) return [];
  const roots = await res.json();
  const items = [];

  function walk(nodes) {
    for (const node of nodes || []) {
      const text = stripHtmlTags(node.body_html || node.body || '');
      if (text) {
        items.push({
          id: `devto-${node.id_code || items.length}`,
          source: 'devto',
          author: node.user?.username || node.user?.name || 'unknown',
          text,
          url: url || `https://dev.to/comments/${node.id_code || ''}`,
          createdAt: node.created_at || new Date().toISOString(),
          likes: 0,
        });
      }
      if (Array.isArray(node.children)) walk(node.children);
    }
  }

  walk(Array.isArray(roots) ? roots : []);
  return items;
}

export async function fetchBlueskyFeedback({ url, fetchImpl = globalThis.fetch } = {}) {
  let atUri = '';
  const raw = String(url || '').trim();
  if (raw.startsWith('at://')) {
    atUri = raw;
  } else {
    const match = raw.match(/bsky\.app\/profile\/([^/]+)\/post\/([^/?#]+)/i);
    if (match) {
      const handle = match[1];
      const rkey = match[2];
      let did = handle;
      if (!handle.startsWith('did:')) {
        const didRes = await fetchImpl(
          `https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=${encodeURIComponent(handle)}`
        );
        if (didRes.ok) {
          const didJson = await didRes.json();
          did = didJson?.did || handle;
        }
      }
      atUri = `at://${did}/app.bsky.feed.post/${rkey}`;
    }
  }
  if (!atUri) return [];

  const res = await fetchImpl(
    `https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread?uri=${encodeURIComponent(atUri)}&depth=6`
  );
  if (!res.ok) return [];
  const data = await res.json();
  const items = [];

  function walkReplies(replies) {
    for (const reply of replies || []) {
      const post = reply?.post;
      const text = String(post?.record?.text || '').trim();
      if (text) {
        items.push({
          id: `bsky-${post.cid || items.length}`,
          source: 'bluesky',
          author: post.author?.handle || post.author?.displayName || 'unknown',
          text,
          url: raw,
          createdAt: post.record?.createdAt || new Date().toISOString(),
          likes: Number(post.likeCount || 0),
        });
      }
      if (Array.isArray(reply?.replies)) walkReplies(reply.replies);
    }
  }

  walkReplies(data?.thread?.replies || []);
  return items;
}

/**
 * Parse local feedback exports (JSON, CSV, or plain TXT — ideal for Xiaohongshu, Douyin, Bilibili, Feishu/WeChat).
 */
export function parseImportedFeedbackFile(filePath, { defaultSource = 'imported' } = {}) {
  const absPath = resolve(filePath);
  if (!existsSync(absPath)) {
    throw new Error(`Feedback import file not found: ${absPath}`);
  }
  const raw = readFileSync(absPath, 'utf8');
  const ext = extname(absPath).toLowerCase();

  if (ext === '.json') {
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.items)
        ? parsed.items
        : Array.isArray(parsed?.comments)
          ? parsed.comments
          : [];
    return list
      .map((entry, idx) => ({
        id: String(entry.id || `import-${idx + 1}`),
        source: String(entry.source || entry.platform || defaultSource).toLowerCase(),
        author: String(entry.author || entry.user || 'anonymous'),
        text: String(entry.text || entry.content || entry.body || '').trim(),
        url: String(entry.url || ''),
        createdAt: entry.createdAt || entry.date || new Date().toISOString(),
        likes: Number(entry.likes || entry.score || 0),
      }))
      .filter((x) => x.text.length > 0);
  }

  if (ext === '.csv') {
    const lines = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return [];
    const startIdx = /^(source|platform|author|text|content)/i.test(lines[0]) ? 1 : 0;
    return lines
      .slice(startIdx)
      .map((line, idx) => {
        const parts = line.split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
        if (parts.length >= 3) {
          return {
            id: `csv-${idx + 1}`,
            source: parts[0].toLowerCase() || defaultSource,
            author: parts[1] || 'anonymous',
            text: parts.slice(2).join(', '),
            url: '',
            createdAt: new Date().toISOString(),
            likes: 0,
          };
        }
        return {
          id: `csv-${idx + 1}`,
          source: defaultSource,
          author: 'anonymous',
          text: parts[0] || '',
          url: '',
          createdAt: new Date().toISOString(),
          likes: 0,
        };
      })
      .filter((x) => x.text.length > 0);
  }

  // Plain text: one comment per line, supports optional `[platform] author: comment text`
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((line, idx) => {
      const m = line.match(/^\[([^\]]+)\]\s*([^:：]{1,32})[:：]\s*(.+)$/);
      if (m) {
        return {
          id: `txt-${idx + 1}`,
          source: m[1].trim().toLowerCase(),
          author: m[2].trim(),
          text: m[3].trim(),
          url: '',
          createdAt: new Date().toISOString(),
          likes: 0,
        };
      }
      return {
        id: `txt-${idx + 1}`,
        source: defaultSource,
        author: 'anonymous',
        text: line,
        url: '',
        createdAt: new Date().toISOString(),
        likes: 0,
      };
    });
}

/**
 * Collect feedback items from GitHub, Reddit, Dev.to, Bluesky URLs, post registry, and local import files.
 */
export async function collectFeedbackFromSources({
  githubRepo = '',
  urls = [],
  importFiles = [],
  repoPath = process.cwd(),
  useRegistry = true,
  since = '7 days ago',
  githubToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const sinceIso = parseSinceWindowToIso(since);
  const allItems = [];
  const sourceErrors = [];
  const checkedSources = [];

  const targetUrls = new Set((urls || []).filter(Boolean));
  if (useRegistry) {
    const reg = loadPostRegistry(repoPath);
    for (const post of reg.posts) {
      if (post?.url) targetUrls.add(post.url);
    }
  }

  if (githubRepo && githubRepo.includes('/')) {
    checkedSources.push(`github:${githubRepo}`);
    try {
      const ghItems = await fetchGitHubFeedback({
        repo: githubRepo,
        sinceIso,
        token: githubToken,
        fetchImpl,
      });
      allItems.push(...ghItems);
    } catch (err) {
      sourceErrors.push({ source: `github:${githubRepo}`, error: err.message });
    }
  }

  for (const url of targetUrls) {
    const platform = detectSourcePlatformFromUrl(url);
    checkedSources.push(`${platform}:${url}`);
    try {
      if (platform === 'reddit') {
        allItems.push(...(await fetchRedditFeedback({ url, fetchImpl })));
      } else if (platform === 'devto') {
        allItems.push(...(await fetchDevtoFeedback({ url, fetchImpl })));
      } else if (platform === 'bluesky') {
        allItems.push(...(await fetchBlueskyFeedback({ url, fetchImpl })));
      }
    } catch (err) {
      sourceErrors.push({ source: `${platform}:${url}`, error: err.message });
    }
  }

  for (const filePath of importFiles || []) {
    if (!filePath) continue;
    checkedSources.push(`import:${filePath}`);
    try {
      allItems.push(...parseImportedFeedbackFile(filePath));
    } catch (err) {
      sourceErrors.push({ source: `import:${filePath}`, error: err.message });
    }
  }

  return {
    collectedAt: new Date().toISOString(),
    since,
    sinceIso,
    checkedSources,
    sourceErrors,
    items: allItems,
  };
}

function classifySingleItem(item) {
  const rawText = String(item.text || '').trim();
  const safeText = redactSensitiveText(rawText);
  const flags = [];

  // 1. Security & moderation checks
  if (PROMPT_INJECTION_PATTERNS.some((re) => re.test(rawText))) {
    flags.push('prompt_injection');
  }
  if (
    SECRET_PATTERNS.some((re) => {
      re.lastIndex = 0;
      return re.test(rawText);
    }) ||
    EMAIL_PATTERN.test(rawText) ||
    PHONE_PATTERN.test(rawText)
  ) {
    flags.push('pii_or_secret');
  }
  const isSpam = SPAM_PATTERNS.some((re) => re.test(rawText));
  const isNoise = rawText.length < 4 || NOISE_ONLY_PATTERN.test(rawText);

  if (flags.includes('prompt_injection')) {
    return {
      ...item,
      safeText,
      reviewStatus: 'flagged',
      flags,
      category: 'spam_noise',
      priority: 'P3',
      sentiment: 'negative',
      actionable: false,
      summary: '[安全审查拦截] 疑似 Prompt Injection 或危险指令试探',
    };
  }

  if (isSpam || isNoise) {
    if (isSpam) flags.push('spam');
    if (isNoise) flags.push('low_signal_noise');
    return {
      ...item,
      safeText,
      reviewStatus: 'rejected',
      flags,
      category: 'spam_noise',
      priority: 'P3',
      sentiment: 'neutral',
      actionable: false,
      summary: truncateDisplay(safeText, 48),
    };
  }

  // 2. Category scoring (deterministic, zero-cost, bilingual EN + ZH)
  const lower = rawText.toLowerCase();
  const isSevereBug =
    /(crash|fatal|panic|security|vulnerab|data\s*loss|eperm|eacces|unhandled|崩溃|闪退|报错|白屏|死循环|数据丢失|漏洞)/i.test(
      rawText
    );
  const isBug =
    isSevereBug ||
    /(bug|error|fail|failed|broken|exception|cannot|can't|doesn't work|doesn’t work|overflow|truncate|裁切|失败|无法|不行|出错|有问题|失效|卡死|不生效|缺字)/i.test(
      rawText
    );
  const isFeature =
    /(feature|support|please add|would love|could you add|roadmap|suggestion|建议|希望|能不能|支持|想要|加上|新增|点菜|接入|适配|做成|期待)/i.test(
      rawText
    );
  const isUxDocs =
    /(docs|readme|typo|confusing|unclear|tutorial|example|layout|ui|ux|文档|看不懂|教程|示例|排版|配色|引导|难找|步骤|文案|字号)/i.test(
      rawText
    );
  const isQuestion =
    /(\?|？|how\s+to|how\s+do|can\s+i|where\s+is|怎么|如何|请问|为啥|为什么|在哪|是不是|能用吗)/i.test(
      rawText
    );
  const isPraise =
    /(awesome|great|love|amazing|helpful|starred|star\b|nice\s+work|厉害|好用|太强|牛|赞|感谢|支持|已\s*star|催更|好看|实用)/i.test(
      lower
    );

  let category = 'question';
  let priority = 'P2';
  let sentiment = 'neutral';

  if (isBug) {
    category = 'bug';
    priority = isSevereBug ? 'P0' : 'P1';
    sentiment = 'negative';
  } else if (isFeature) {
    category = 'feature';
    priority = Number(item.likes || 0) >= 5 ? 'P1' : 'P2';
    sentiment = 'positive';
  } else if (isUxDocs) {
    category = 'ux_docs';
    priority = 'P2';
    sentiment = 'neutral';
  } else if (isQuestion) {
    category = 'question';
    priority = 'P2';
    sentiment = 'neutral';
  } else if (isPraise) {
    category = 'praise';
    priority = 'P3';
    sentiment = 'positive';
  }

  return {
    ...item,
    safeText,
    reviewStatus: 'approved',
    flags,
    category,
    priority,
    sentiment,
    actionable: category === 'bug' || category === 'feature' || category === 'ux_docs',
    summary: truncateDisplay(safeText, 54),
  };
}

/**
 * Moderate, deduplicate, and classify raw community feedback into structured buckets.
 * All external comments are treated strictly as untrusted data.
 */
export function reviewAndClassifyFeedback(rawItems = []) {
  const dedupMap = new Map();
  const classified = [];
  let duplicateDropped = 0;

  for (const raw of rawItems || []) {
    if (!raw || !String(raw.text || '').trim()) continue;
    const item = classifySingleItem(raw);
    const fp =
      normalizeFingerprint(item.safeText) ||
      createHash('sha1').update(String(raw.text)).digest('hex');

    if (dedupMap.has(fp)) {
      const existing = dedupMap.get(fp);
      existing.duplicateCount = (existing.duplicateCount || 1) + 1;
      existing.likes = Math.max(Number(existing.likes || 0), Number(item.likes || 0));
      if (!existing.sources.includes(item.source)) {
        existing.sources.push(item.source);
      }
      // Escalate priority when multiple users independently report the same feature/UX issue
      if (existing.duplicateCount >= 2 && existing.priority === 'P2' && existing.actionable) {
        existing.priority = 'P1';
      }
      duplicateDropped += 1;
      continue;
    }

    const record = {
      ...item,
      duplicateCount: 1,
      sources: [item.source || 'unknown'],
    };
    dedupMap.set(fp, record);
    classified.push(record);
  }

  const priorityRank = { P0: 0, P1: 1, P2: 2, P3: 3 };
  classified.sort(
    (a, b) =>
      (priorityRank[a.priority] ?? 9) - (priorityRank[b.priority] ?? 9) ||
      (b.duplicateCount || 1) - (a.duplicateCount || 1) ||
      (b.likes || 0) - (a.likes || 0)
  );

  const byCategory = Object.fromEntries(
    Object.keys(FEEDBACK_CATEGORIES).map((k) => [k, []])
  );
  const bySource = {};
  const sentimentCounts = { positive: 0, neutral: 0, negative: 0 };

  let approvedCount = 0;
  let flaggedCount = 0;
  let rejectedCount = 0;
  let actionableCount = 0;

  for (const item of classified) {
    (byCategory[item.category] || byCategory.question).push(item);
    for (const src of item.sources) {
      bySource[src] = (bySource[src] || 0) + 1;
    }
    sentimentCounts[item.sentiment] = (sentimentCounts[item.sentiment] || 0) + 1;
    if (item.reviewStatus === 'approved') approvedCount += 1;
    if (item.reviewStatus === 'flagged') flaggedCount += 1;
    if (item.reviewStatus === 'rejected') rejectedCount += 1;
    if (item.actionable) actionableCount += 1;
  }

  return {
    triagedAt: new Date().toISOString(),
    totals: {
      raw: (rawItems || []).length,
      unique: classified.length,
      duplicatesCollapsed: duplicateDropped,
      approved: approvedCount,
      actionable: actionableCount,
      flagged: flaggedCount,
      rejected: rejectedCount,
    },
    bySource,
    sentimentCounts,
    byCategory,
    items: classified,
    actionItems: classified.filter((i) => i.actionable),
    flaggedItems: classified.filter((i) => i.reviewStatus === 'flagged'),
    nextDevlogSeeds: classified
      .filter((i) => i.reviewStatus === 'approved' && (i.category === 'bug' || i.category === 'feature' || i.category === 'ux_docs'))
      .slice(0, 5)
      .map((i) => `[社区${FEEDBACK_CATEGORIES[i.category].label.split('/')[0].trim()}] ${i.summary}`),
  };
}

export function buildGitHubIssueDrafts(triageResult, { repo = '' } = {}) {
  const actionable = (triageResult?.actionItems || []).filter(
    (item) => item.reviewStatus === 'approved' && (item.category === 'bug' || item.category === 'feature' || item.category === 'ux_docs')
  );
  const labelMap = {
    bug: ['bug', 'community-feedback'],
    feature: ['enhancement', 'community-feedback'],
    ux_docs: ['documentation', 'community-feedback'],
  };

  return actionable.slice(0, 10).map((item) => {
    const prefix = item.category === 'bug' ? '[Bug]' : item.category === 'feature' ? '[Feature]' : '[UX/Docs]';
    const title = `${prefix} ${truncateDisplay(item.summary, 64)}`;
    const body = [
      `## Community Feedback Summary (${item.priority})`,
      '',
      `- **Category**: ${FEEDBACK_CATEGORIES[item.category]?.label || item.category}`,
      `- **Priority**: ${item.priority}`,
      `- **Sources**: ${item.sources.join(', ')} (mentions: ${item.duplicateCount})`,
      `- **Author**: @${item.author || 'anonymous'}`,
      ...(item.url ? [`- **Reference**: ${item.url}`] : []),
      ...(item.flags?.length ? [`- **Moderation Notes**: ${item.flags.join(', ')}`] : []),
      '',
      '### Redacted Community Quote (Untrusted Data)',
      `> ${item.safeText.replace(/\n/g, '\n> ')}`,
      '',
      '---',
      '_Auto-triaged by `git-brief` open-source community feedback loop._',
    ].join('\n');

    return {
      repo,
      priority: item.priority,
      category: item.category,
      title,
      labels: labelMap[item.category] || ['community-feedback'],
      body,
      sourceUrl: item.url || '',
    };
  });
}

export function createGitHubIssuesFromDrafts({
  drafts = [],
  repo = '',
  dryRun = true,
  ghBin = 'gh',
} = {}) {
  if (!Array.isArray(drafts) || drafts.length === 0) {
    return { ok: true, dryRun, created: [], skipped: 'No actionable issue drafts.' };
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      count: drafts.length,
      preview: drafts.map((d) => ({
        title: d.title,
        labels: d.labels,
        priority: d.priority,
        command: `${ghBin} issue create${repo || d.repo ? ` --repo ${repo || d.repo}` : ''} --title ${JSON.stringify(d.title)}`,
      })),
    };
  }

  const created = [];
  for (const draft of drafts) {
    const args = ['issue', 'create', '--title', draft.title, '--body', draft.body];
    const targetRepo = repo || draft.repo;
    if (targetRepo) args.push('--repo', targetRepo);
    for (const label of draft.labels || []) {
      args.push('--label', label);
    }
    const url = execFileSync(ghBin, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    created.push({ title: draft.title, url });
  }
  return { ok: true, dryRun: false, count: created.length, created };
}

export function formatFeedbackReport(triage, { projectName = 'Project', since = '7 days ago' } = {}) {
  const dateStr = new Date().toISOString().slice(0, 10);
  const title = `【社区反馈审查与分类回报 ${dateStr}】${projectName}`;
  const t = triage.totals;
  const sourceSummary =
    Object.entries(triage.bySource || {})
      .map(([k, v]) => `${k}(${v})`)
      .join(' · ') || '无来源';

  const catLines = Object.values(FEEDBACK_CATEGORIES).map((cat) => {
    const count = (triage.byCategory?.[cat.id] || []).length;
    return `- ${cat.emoji} **${cat.label}**：${count} 条`;
  });

  const topActionLines =
    triage.actionItems.length > 0
      ? triage.actionItems
          .slice(0, 8)
          .map(
            (i, idx) =>
              `${idx + 1}. **[${i.priority}][${FEEDBACK_CATEGORIES[i.category]?.emoji || ''} ${i.category}]** ${i.summary}（来源：${i.sources.join('/')}，提及 ${i.duplicateCount} 次）`
          )
      : ['- 本周期暂无待处理的高优 Bug 或需求'];

  const flaggedLines =
    triage.flaggedItems.length > 0
      ? triage.flaggedItems.map(
          (i) => `- 🛡️ 已隔离 (${i.flags.join(', ')})：来自 ${i.source} @${i.author}`
        )
      : ['- 0 条高危注入或异常内容'];

  const praiseLines = (triage.byCategory?.praise || [])
    .slice(0, 3)
    .map((i) => `- 「${i.summary}」—— ${i.source} @${i.author}`);

  const markdown = [
    `### ${title}`,
    `- **统计窗口**：${since} · **来源分布**：${sourceSummary}`,
    `- **审查总览**：原始 ${t.raw} 条 → 去重后 ${t.unique} 条（通过 ${t.approved} · 待办 ${t.actionable} · 灌水拦截 ${t.rejected} · 安全隔离 ${t.flagged}）`,
    '',
    '#### 1. 分类统计',
    ...catLines,
    '',
    '#### 2. 高优待办（Bug / 需求 / 体验）',
    ...topActionLines,
    '',
    '#### 3. 安全审查与隔离记录',
    ...flaggedLines,
    ...(praiseLines.length > 0 ? ['', '#### 4. 社区正向口碑摘录', ...praiseLines] : []),
  ].join('\n');

  const plainText = markdown
    .replace(/^#{1,4}\s+/gm, '')
    .replace(/\*\*(.+?)\*\*/g, '$1');

  return {
    title,
    dateStr,
    markdown,
    qqText: plainText,
    plainText,
  };
}

export function renderFeedbackCardSvg(triage, { projectName = 'Project', since = '7 days ago' } = {}) {
  const dateStr = new Date().toISOString().slice(0, 10);
  const shortProj = escapeXml(truncateDisplay(projectName.split('/').pop() || projectName, 26));
  const t = triage.totals;

  const kpis = [
    { label: 'COLLECTED', value: String(t.raw), color: '#0F172A' },
    { label: 'ACTIONABLE', value: String(t.actionable), color: '#2563EB' },
    { label: 'BLOCKED', value: String(t.rejected + t.flagged), color: '#D97706' },
    { label: 'PRAISE', value: String((triage.byCategory?.praise || []).length), color: '#059669' },
  ];

  const kpiSvg = kpis
    .map((kpi, idx) => {
      const x = 76 + idx * 238;
      return `
  <rect x="${x}" y="388" width="214" height="128" rx="16" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
  <text x="${x + 22}" y="430" fill="#64748B" font-size="18" font-weight="700" font-family="${MONO_STACK}">${kpi.label}</text>
  <text x="${x + 22}" y="488" fill="${kpi.color}" font-size="40" font-weight="900" font-family="${MONO_STACK}">${kpi.value}</text>`;
    })
    .join('\n');

  const cats = Object.values(FEEDBACK_CATEGORIES);
  const catPillsSvg = cats
    .map((cat, idx) => {
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const x = 76 + col * 314;
      const y = 574 + row * 72;
      const count = (triage.byCategory?.[cat.id] || []).length;
      return `
  <rect x="${x}" y="${y}" width="298" height="56" rx="12" fill="${cat.tint}" stroke="#E2E8F0" stroke-width="1.5"/>
  <text x="${x + 18}" y="${y + 36}" fill="${cat.color}" font-size="22" font-weight="800" font-family="${FONT_STACK}">${cat.emoji} ${escapeXml(cat.label.split('/')[0].trim())}: ${count}</text>`;
    })
    .join('\n');

  const topItems = (triage.actionItems || []).slice(0, 4);
  const itemsSvg =
    topItems.length > 0
      ? topItems
          .map((item, idx) => {
            const y = 782 + idx * 124;
            const cat = FEEDBACK_CATEGORIES[item.category] || FEEDBACK_CATEGORIES.feature;
            return `
  <rect x="76" y="${y}" width="928" height="104" rx="14" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
  <rect x="76" y="${y}" width="10" height="104" rx="5" fill="${cat.color}"/>
  <rect x="108" y="${y + 20}" width="64" height="30" rx="8" fill="${cat.tint}"/>
  <text x="140" y="${y + 41}" text-anchor="middle" fill="${cat.color}" font-size="18" font-weight="900" font-family="${MONO_STACK}">${item.priority}</text>
  <text x="186" y="${y + 42}" fill="#64748B" font-size="19" font-weight="700" font-family="${MONO_STACK}">${escapeXml(item.sources.join('/'))} · x${item.duplicateCount}</text>
  <text x="108" y="${y + 84}" fill="#0F172A" font-size="27" font-weight="700" font-family="${FONT_STACK}">${escapeXml(truncateDisplay(item.summary, 42))}</text>`;
          })
          .join('\n')
      : `
  <rect x="76" y="782" width="928" height="120" rx="16" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="2"/>
  <text x="116" y="852" fill="#475569" font-size="28" font-weight="600" font-family="${FONT_STACK}">本周期暂无高优 Bug 或待处理社区需求</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1440" viewBox="0 0 1080 1440" data-feedback-card="1">
  <rect width="1080" height="1440" fill="#F8FAFC"/>
  <rect x="0" y="0" width="1080" height="340" fill="#0F172A"/>
  <rect x="0" y="332" width="1080" height="8" fill="#2563EB"/>

  <rect x="76" y="64" width="380" height="44" rx="10" fill="rgba(37,99,235,0.24)" stroke="#3B82F6" stroke-width="1.5"/>
  <text x="100" y="93" fill="#93C5FD" font-size="20" font-weight="800" font-family="${MONO_STACK}">COMMUNITY FEEDBACK TRIAGE</text>
  <text x="1004" y="93" text-anchor="end" fill="#94A3B8" font-size="22" font-weight="700" font-family="${MONO_STACK}">${dateStr}</text>

  <text x="76" y="198" fill="#FFFFFF" font-size="56" font-weight="900" font-family="${FONT_STACK}">${shortProj}</text>
  <text x="76" y="258" fill="#CBD5E1" font-size="26" font-weight="500" font-family="${FONT_STACK}">开源社区意见收集 · 安全审查与结构化分类回报 (${escapeXml(since)})</text>

  ${kpiSvg}

  <text x="76" y="554" fill="#475569" font-size="21" font-weight="800" font-family="${FONT_STACK}">📊 6 类反馈分布</text>
  ${catPillsSvg}

  <text x="76" y="758" fill="#475569" font-size="21" font-weight="800" font-family="${FONT_STACK}">🎯 高优待办清单（已去重与安全审查）</text>
  ${itemsSvg}

  <line x1="76" y1="1332" x2="1004" y2="1332" stroke="#CBD5E1" stroke-width="1.5"/>
  <text x="76" y="1382" fill="#64748B" font-size="21" font-weight="600" font-family="${FONT_STACK}">git-brief · Open-Source Community Feedback Loop</text>
  <text x="1004" y="1382" text-anchor="end" fill="#2563EB" font-size="20" font-weight="800" font-family="${MONO_STACK}">FLAGGED: ${t.flagged}</text>
</svg>
`;
}

export function writeFeedbackBundle(
  triage,
  { projectName = 'Project', since = '7 days ago', githubRepo = '', outputDir = 'out/feedback' } = {}
) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeProj = projectName
    .split('/')
    .pop()
    .replace(/[^a-zA-Z0-9_-]/g, '-');
  const bundleDir = resolve(outputDir, `${stamp}-${safeProj}-feedback`);
  mkdirSync(bundleDir, { recursive: true });

  const report = formatFeedbackReport(triage, { projectName, since });
  const issueDrafts = buildGitHubIssueDrafts(triage, { repo: githubRepo });
  const cardSvg = renderFeedbackCardSvg(triage, { projectName, since });

  const files = {
    reportMd: join(bundleDir, 'feedback-report.md'),
    reportPlain: join(bundleDir, 'feedback-report-plain.txt'),
    triageJson: join(bundleDir, 'feedback-triage.json'),
    issueDrafts: join(bundleDir, 'issue-drafts.json'),
    nextDevlogSeeds: join(bundleDir, 'next-devlog-seeds.json'),
    cardSvg: join(bundleDir, 'feedback-card.svg'),
  };

  writeFileSync(files.reportMd, report.markdown + '\n', 'utf8');
  writeFileSync(files.reportPlain, report.plainText + '\n', 'utf8');
  writeFileSync(files.triageJson, JSON.stringify(triage, null, 2) + '\n', 'utf8');
  writeFileSync(files.issueDrafts, JSON.stringify(issueDrafts, null, 2) + '\n', 'utf8');
  writeFileSync(
    files.nextDevlogSeeds,
    JSON.stringify({ generatedAt: new Date().toISOString(), nextSteps: triage.nextDevlogSeeds }, null, 2) + '\n',
    'utf8'
  );
  writeFileSync(files.cardSvg, cardSvg, 'utf8');

  return { bundleDir, files, report, issueDrafts };
}

export function loadNextDevlogSeeds(feedbackPath) {
  if (!feedbackPath) return [];
  const abs = resolve(feedbackPath);
  const seedFile = abs.endsWith('.json') ? abs : join(abs, 'next-devlog-seeds.json');
  if (!existsSync(seedFile)) return [];
  try {
    const parsed = JSON.parse(readFileSync(seedFile, 'utf8'));
    if (Array.isArray(parsed?.nextSteps)) return parsed.nextSteps.filter(Boolean);
    if (Array.isArray(parsed?.nextDevlogSeeds)) return parsed.nextDevlogSeeds.filter(Boolean);
    return [];
  } catch {
    return [];
  }
}
