import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { resolveDateWindow } from './analytics.js';
import { redactInternalText } from './git-context.js';

export const SUPPORTED_AGENT_SOURCES = ['antigravity', 'dsh', 'claude', 'codex'];

const MAX_FILE_READ_BYTES = 2 * 1024 * 1024; // 2 MB cap per session file for speed

const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_RE = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d{9}(?!\d)/g;
const USER_HOME_PATH_RE = /(?:\/Users\/[^/\s"'`]+|\/home\/[^/\s"'`]+|[A-Za-z]:\\Users\\[^\\\s"'`]+)/g;

const CHITCHAT_EXACT_RE =
  /^(?:ok|okay|yes|no|yep|nope|sure|thanks|thank you|thx|hi|hello|hey|good|great|nice|cool|continue|go|done|next|好的|好|可以|行|嗯|嗯嗯|谢谢|感谢|全做|继续|看一下|看看|开始|交给你了|没问题|明白了|收到|哈哈|哈哈哈|你好|在吗)$/i;

const CHITCHAT_SHORT_RE =
  /(?:记得我是谁|你是谁|小猫|早上好|晚安|吃了吗|天气怎么样|讲个笑话)/i;

/**
 * Parse a git-style `--since` / `--until` expression into epoch milliseconds.
 */
export function parseSinceTimestampMs(expr = '24 hours ago', nowMs = Date.now()) {
  const raw = String(expr || '').trim();
  if (!raw) return nowMs - 86_400_000;
  const rel = raw.match(/^(\d+)\s+(minute|minutes|hour|hours|day|days|week|weeks|month|months)\s+ago$/i);
  if (rel) {
    const n = Number(rel[1]) || 1;
    const unit = rel[2].toLowerCase();
    const mult = unit.startsWith('min')
      ? 60_000
      : unit.startsWith('hour')
        ? 3_600_000
        : unit.startsWith('day')
          ? 86_400_000
          : unit.startsWith('week')
            ? 7 * 86_400_000
            : 30 * 86_400_000;
    return nowMs - n * mult;
  }
  const parsed = Date.parse(raw.replace(' ', 'T'));
  if (Number.isFinite(parsed)) return parsed;
  return nowMs - 86_400_000;
}

/**
 * Privacy-first sanitizer for local agent session snippets.
 * Always strips secrets, emails, phone numbers, and local username paths.
 */
export function sanitizeAgentText(text = '', { redactInternal = false } = {}) {
  let clean = String(text || '')
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, '')
    .replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, '')
    .replace(/<\/?USER_REQUEST>/gi, '')
    .replace(/^\/(?:goal|plan|boost|teamwork|grill-me|compact|schedule|browser|learn)\b\s*/i, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Always mask local user home paths, emails, phone numbers, and secrets
  clean = clean
    .replace(USER_HOME_PATH_RE, '~')
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(PHONE_RE, '[REDACTED_PHONE]')
    .replace(
      /\b(?:sk-[a-zA-Z0-9_-]{16,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[a-zA-Z0-9-]{10,}|Bearer\s+[a-zA-Z0-9._-]{16,})\b/gi,
      '[REDACTED_SECRET]'
    );

  if (redactInternal) {
    clean = redactInternalText(clean);
  }
  return clean.slice(0, 140).trim();
}

export function isSubstantiveWorkTask(text = '') {
  const clean = String(text || '').trim();
  if (!clean) return false;
  if (CHITCHAT_EXACT_RE.test(clean)) return false;
  if (CHITCHAT_SHORT_RE.test(clean)) return false;
  // Require enough substance (at least 6 CJK chars or 12 ASCII chars)
  const cjkCount = (clean.match(/[\u4e00-\u9fff]/g) || []).length;
  if (cjkCount >= 6) return true;
  if (clean.length >= 12 && /[a-zA-Z0-9\u4e00-\u9fff]{3,}/.test(clean)) return true;
  return false;
}

function readTailSafe(filePath) {
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size === 0) return '';
    const raw = readFileSync(filePath, 'utf8');
    return raw.length > MAX_FILE_READ_BYTES ? raw.slice(-MAX_FILE_READ_BYTES) : raw;
  } catch {
    return '';
  }
}

function parseTimestampMs(val, fallbackMs = 0) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val < 1e12 ? val * 1000 : val;
  }
  if (typeof val === 'string' && val.trim()) {
    const num = Number(val);
    if (Number.isFinite(num) && /^\d+(?:\.\d+)?$/.test(val.trim())) {
      return num < 1e12 ? num * 1000 : num;
    }
    const ms = Date.parse(val);
    if (Number.isFinite(ms)) return ms;
  }
  return fallbackMs;
}

function extractUserTextFromMessage(obj) {
  if (!obj || typeof obj !== 'object') return '';
  if (typeof obj.content === 'string') return obj.content;
  if (Array.isArray(obj.content)) {
    return obj.content
      .map((part) => (typeof part === 'string' ? part : part?.text || ''))
      .filter(Boolean)
      .join(' ');
  }
  if (obj.message) return extractUserTextFromMessage(obj.message);
  if (typeof obj.text === 'string') return obj.text;
  if (typeof obj.prompt === 'string') return obj.prompt;
  if (typeof obj.display === 'string') return obj.display;
  if (typeof obj.title === 'string') return obj.title;
  return '';
}

function scanAntigravitySessions({ rootDir, sinceMs, untilMs, redactInternal }) {
  if (!rootDir || !existsSync(rootDir)) return [];
  const sessions = [];
  let entries = [];
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const convDir = join(rootDir, entry.name);
    const transcriptPath = join(convDir, '.system_generated', 'logs', 'transcript.jsonl');

    let latestMs = 0;
    const prompts = [];
    const artifacts = [];

    if (existsSync(transcriptPath)) {
      let st;
      try {
        st = statSync(transcriptPath);
      } catch {
        st = null;
      }
      if (st && st.mtimeMs >= sinceMs) {
        const lines = readTailSafe(transcriptPath).split('\n').filter(Boolean);
        for (const line of lines) {
          let row;
          try {
            row = JSON.parse(line);
          } catch {
            continue;
          }
          if (row.type !== 'USER_INPUT' || row.source === 'SYSTEM') continue;
          const ts = parseTimestampMs(row.created_at, st.mtimeMs);
          if (ts < sinceMs || (untilMs && ts > untilMs)) continue;
          const reqMatch = String(row.content || '').match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
          const rawText = reqMatch ? reqMatch[1] : row.content || '';
          const clean = sanitizeAgentText(rawText, { redactInternal });
          if (isSubstantiveWorkTask(clean)) {
            prompts.push({ text: clean, ts });
            if (ts > latestMs) latestMs = ts;
          }
        }
      }
    }

    // Also inspect top-level markdown artifacts modified in the window
    try {
      for (const f of readdirSync(convDir, { withFileTypes: true })) {
        if (!f.isFile() || !f.name.endsWith('.md')) continue;
        const fp = join(convDir, f.name);
        const fst = statSync(fp);
        if (fst.mtimeMs >= sinceMs && (!untilMs || fst.mtimeMs <= untilMs)) {
          artifacts.push(f.name.replace(/\.md$/, ''));
          if (fst.mtimeMs > latestMs) latestMs = fst.mtimeMs;
        }
      }
    } catch {
      // Non-fatal
    }

    if (prompts.length > 0 || artifacts.length > 0) {
      const headline =
        prompts.length > 0
          ? prompts[prompts.length - 1].text
          : `Updated artifacts: ${artifacts.slice(0, 3).join(', ')}`;
      sessions.push({
        source: 'antigravity',
        sourceLabel: 'Antigravity',
        sessionId: entry.name.slice(0, 12),
        timestamp: new Date(latestMs || Date.now()).toISOString(),
        date: new Date(latestMs || Date.now()).toISOString().slice(0, 10),
        summary: headline,
        taskCount: Math.max(1, prompts.length),
        artifacts: artifacts.slice(0, 4),
      });
    }
  }
  return sessions;
}

function collectJsonlFiles(rootDir, maxDepth = 3) {
  const out = [];
  function walk(dir, depth) {
    if (!existsSync(dir)) return;
    let entries = [];
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isFile() && (e.name.endsWith('.jsonl') || e.name.endsWith('.json'))) {
        out.push(full);
      } else if (e.isDirectory() && depth < maxDepth && !e.name.startsWith('.') && e.name !== 'node_modules') {
        walk(full, depth + 1);
      }
    }
  }
  walk(rootDir, 0);
  return out;
}

function scanGenericAgentDir({ source, sourceLabel, dirs = [], sinceMs, untilMs, redactInternal }) {
  const sessions = [];
  const seenFiles = new Set();

  for (const dir of dirs) {
    if (!dir || !existsSync(dir)) continue;
    const files = statSync(dir).isFile() ? [dir] : collectJsonlFiles(dir, 3);

    for (const filePath of files) {
      const abs = resolve(filePath);
      if (seenFiles.has(abs)) continue;
      seenFiles.add(abs);

      let st;
      try {
        st = statSync(abs);
      } catch {
        continue;
      }
      if (st.mtimeMs < sinceMs) continue;

      const raw = readTailSafe(abs);
      if (!raw) continue;

      const prompts = [];
      let latestMs = 0;

      if (abs.endsWith('.json')) {
        try {
          const parsed = JSON.parse(raw);
          const list = Array.isArray(parsed)
            ? parsed
            : Array.isArray(parsed?.messages)
              ? parsed.messages
              : Array.isArray(parsed?.items)
                ? parsed.items
                : [parsed];
          for (const item of list) {
            const role = String(item?.role || item?.type || '').toLowerCase();
            if (role && role !== 'user' && role !== 'user_input' && role !== 'human' && !item?.prompt && !item?.title) {
              continue;
            }
            const ts = parseTimestampMs(item?.timestamp || item?.createdAt || item?.created_at || item?.ts, st.mtimeMs);
            if (ts < sinceMs || (untilMs && ts > untilMs)) continue;
            const clean = sanitizeAgentText(extractUserTextFromMessage(item), { redactInternal });
            if (isSubstantiveWorkTask(clean)) {
              prompts.push({ text: clean, ts });
              if (ts > latestMs) latestMs = ts;
            }
          }
        } catch {
          // Skip invalid JSON
        }
      } else {
        for (const line of raw.split('\n').filter(Boolean)) {
          let row;
          try {
            row = JSON.parse(line);
          } catch {
            continue;
          }
          const rowType = String(row?.type || row?.role || '').toLowerCase();
          const payloadType = String(row?.payload?.type || '').toLowerCase();
          const isUserRow =
            rowType === 'user' ||
            rowType === 'user_input' ||
            rowType === 'human' ||
            payloadType === 'user_message' ||
            typeof row?.display === 'string' ||
            typeof row?.prompt === 'string' ||
            (typeof row?.text === 'string' && !rowType);
          if (!isUserRow) continue;

          const ts = parseTimestampMs(
            row?.timestamp || row?.created_at || row?.createdAt || row?.ts || row?.payload?.timestamp,
            st.mtimeMs
          );
          if (ts < sinceMs || (untilMs && ts > untilMs)) continue;

          const rawText =
            payloadType === 'user_message'
              ? row?.payload?.message || row?.payload?.text || ''
              : extractUserTextFromMessage(row);
          const clean = sanitizeAgentText(rawText, { redactInternal });
          if (isSubstantiveWorkTask(clean)) {
            prompts.push({ text: clean, ts });
            if (ts > latestMs) latestMs = ts;
          }
        }
      }

      if (prompts.length > 0) {
        const headline = prompts[prompts.length - 1].text;
        sessions.push({
          source,
          sourceLabel,
          sessionId: basename(abs).replace(/\.(?:jsonl|json)$/, '').slice(0, 16),
          timestamp: new Date(latestMs || st.mtimeMs).toISOString(),
          date: new Date(latestMs || st.mtimeMs).toISOString().slice(0, 10),
          summary: headline,
          taskCount: prompts.length,
          artifacts: [],
        });
      }
    }
  }

  return sessions;
}

/**
 * Read-only, local-only collector for AI coding/workplace agent sessions
 * (Antigravity, DSH, Claude Code, Codex). Opt-in only; always privacy-sanitized.
 */
export function collectAgentActivity({
  sources = SUPPORTED_AGENT_SOURCES,
  since = '24 hours ago',
  until = '',
  rangePreset = '',
  redactInternal = true,
  maxItems = 12,
  now = new Date(),
  customPaths = {},
} = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now) || Date.now();
  const window = resolveDateWindow({ since, until, preset: rangePreset, now: new Date(nowMs) });
  const sinceMs = parseSinceTimestampMs(window.since || since || '24 hours ago', nowMs);
  const untilMs = window.until ? parseSinceTimestampMs(window.until, nowMs) : 0;

  const requested = (Array.isArray(sources) ? sources : String(sources || '').split(','))
    .map((s) => String(s || '').trim().toLowerCase())
    .filter((s) => SUPPORTED_AGENT_SOURCES.includes(s));
  const activeSources = requested.length > 0 ? [...new Set(requested)] : [...SUPPORTED_AGENT_SOURCES];

  const home = homedir();
  const pathMap = {
    antigravity:
      customPaths.antigravity ||
      process.env.ANTIGRAVITY_BRAIN_DIR ||
      join(home, '.gemini', 'antigravity', 'brain'),
    dsh: customPaths.dsh ||
      process.env.DSH_SESSIONS_DIR || [
        join(home, '.dsh', 'sessions'),
        join(home, '.dsh', 'conversations'),
        join(home, '.dsh', 'history.jsonl'),
        join(home, '.config', 'dsh', 'sessions'),
      ],
    claude: customPaths.claude ||
      process.env.CLAUDE_SESSIONS_DIR || [
        join(home, '.claude', 'projects'),
        join(home, '.claude', 'history.jsonl'),
      ],
    codex: customPaths.codex ||
      process.env.CODEX_SESSIONS_DIR || [
        join(home, '.codex', 'sessions'),
        join(home, '.codex', 'history.jsonl'),
      ],
  };

  const collected = [];
  const checkedSources = [];

  if (activeSources.includes('antigravity')) {
    checkedSources.push('antigravity');
    collected.push(
      ...scanAntigravitySessions({
        rootDir: pathMap.antigravity,
        sinceMs,
        untilMs,
        redactInternal,
      })
    );
  }
  if (activeSources.includes('dsh')) {
    checkedSources.push('dsh');
    const dirs = Array.isArray(pathMap.dsh) ? pathMap.dsh : [pathMap.dsh];
    collected.push(
      ...scanGenericAgentDir({
        source: 'dsh',
        sourceLabel: 'DSH',
        dirs,
        sinceMs,
        untilMs,
        redactInternal,
      })
    );
  }
  if (activeSources.includes('claude')) {
    checkedSources.push('claude');
    const dirs = Array.isArray(pathMap.claude) ? pathMap.claude : [pathMap.claude];
    collected.push(
      ...scanGenericAgentDir({
        source: 'claude',
        sourceLabel: 'Claude Code',
        dirs,
        sinceMs,
        untilMs,
        redactInternal,
      })
    );
  }
  if (activeSources.includes('codex')) {
    checkedSources.push('codex');
    const dirs = Array.isArray(pathMap.codex) ? pathMap.codex : [pathMap.codex];
    collected.push(
      ...scanGenericAgentDir({
        source: 'codex',
        sourceLabel: 'Codex',
        dirs,
        sinceMs,
        untilMs,
        redactInternal,
      })
    );
  }

  // Deduplicate similar summaries across sources & sort newest-first
  collected.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  const seenKey = new Set();
  const items = [];
  for (const item of collected) {
    const key = `${item.source}:${item.summary.toLowerCase().slice(0, 64)}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    items.push(item);
    if (items.length >= Math.max(1, Number(maxItems) || 12)) break;
  }

  const bySource = {};
  for (const s of checkedSources) bySource[s] = 0;
  for (const item of items) bySource[item.source] = (bySource[item.source] || 0) + 1;

  return {
    enabled: true,
    checkedSources,
    totalSessions: items.length,
    bySource,
    items,
  };
}
