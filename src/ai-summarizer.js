import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { SUPPORTED_AI_PROVIDERS } from './config.js';

export { SUPPORTED_AI_PROVIDERS };

const PROVIDER_DEFAULTS = {
  deepseek: { envKey: 'DEEPSEEK_API_KEY', endpoint: 'https://api.deepseek.com/v1/chat/completions', model: 'deepseek-chat', protocol: 'openai' },
  openai: { envKey: 'OPENAI_API_KEY', endpoint: 'https://api.openai.com/v1/chat/completions', model: 'gpt-4o-mini', protocol: 'openai' },
  gemini: { envKey: 'GEMINI_API_KEY', endpoint: 'https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent', model: 'gemini-2.0-flash', protocol: 'gemini' },
  anthropic: { envKey: 'ANTHROPIC_API_KEY', endpoint: 'https://api.anthropic.com/v1/messages', model: 'claude-3-5-haiku-latest', protocol: 'anthropic' },
  custom_openai: { envKey: 'OPENAI_API_KEY', endpoint: '', model: 'gpt-4o-mini', protocol: 'openai' },
};

const AUTO_PRIORITY = ['deepseek', 'openai', 'gemini', 'anthropic'];

export function resolveAiProviderConfig({ provider = 'auto', model, endpoint, apiKey, env = process.env } = {}) {
  const requested = String(provider || 'auto').toLowerCase();
  if (requested === 'auto') {
    for (const id of AUTO_PRIORITY) {
      const def = PROVIDER_DEFAULTS[id];
      const key = apiKey || env[def.envKey];
      if (key) {
        return { configured: true, provider: id, model: model || def.model, endpoint: endpoint || def.endpoint, apiKey: key, protocol: def.protocol, source: apiKey ? 'explicit' : `env:${def.envKey}` };
      }
    }
    return { configured: false, provider: 'auto', model: '', endpoint: '', apiKey: '', protocol: 'openai', source: 'none' };
  }
  const def = PROVIDER_DEFAULTS[requested] || PROVIDER_DEFAULTS.openai;
  const key = apiKey || env[def.envKey] || '';
  return {
    configured: Boolean(key && (endpoint || def.endpoint)),
    provider: requested,
    model: model || def.model,
    endpoint: endpoint || def.endpoint,
    apiKey: key,
    protocol: def.protocol,
    source: apiKey ? 'explicit' : key ? `env:${def.envKey}` : 'none',
  };
}

export function getAiKeyStatus(options = {}) {
  const resolved = resolveAiProviderConfig(options);
  return { configured: resolved.configured, provider: resolved.provider, model: resolved.model, source: resolved.source };
}

export function parseSummaryJson(rawText = '') {
  const cleaned = String(rawText || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const obj = JSON.parse(cleaned.slice(start, end + 1));
    return {
      title: typeof obj.title === 'string' ? obj.title.trim() : '',
      highlights: Array.isArray(obj.highlights) ? obj.highlights.map(String).filter(Boolean).slice(0, 5) : [],
      pitfalls: Array.isArray(obj.pitfalls) ? obj.pitfalls.map(String).filter(Boolean).slice(0, 3) : [],
      nextSteps: Array.isArray(obj.nextSteps) ? obj.nextSteps.map(String).filter(Boolean).slice(0, 3) : [],
    };
  } catch {
    return null;
  }
}

export function mergeAiSummary(manual = {}, aiSummary = {}) {
  return {
    title: manual.title || aiSummary.title || '',
    highlights: manual.highlights?.length > 0 ? manual.highlights : aiSummary.highlights || [],
    pitfalls: manual.pitfalls?.length > 0 ? manual.pitfalls : aiSummary.pitfalls || [],
    nextSteps: manual.nextSteps?.length > 0 ? manual.nextSteps : aiSummary.nextSteps || [],
  };
}

function collectStatLog(repoPath, since = '24 hours ago') {
  try {
    return execFileSync('git', ['log', `--since=${since}`, '--stat', '-n', '20'], {
      cwd: repoPath,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).slice(0, 5000);
  } catch {
    return '';
  }
}

export async function summarizeWithAI({
  context = {},
  repoPath = process.cwd(),
  since = '24 hours ago',
  provider = 'auto',
  model,
  endpoint,
  apiKey,
  dryRun = false,
  fetchImpl = globalThis.fetch,
  env = process.env,
} = {}) {
  const cfg = resolveAiProviderConfig({ provider, model, endpoint, apiKey, env });
  if (!cfg.configured) {
    return { ok: false, reason: 'NO_API_KEY', message: 'No LLM API key found; falling back to git commits.' };
  }

  const systemPrompt =
    'You are a senior staff engineer writing a concise, factual executive engineering brief. Never use slang or fictional personas. Return strict JSON: {"title":"...","highlights":[...],"pitfalls":[...],"nextSteps":[...]}.';
  const statLog = collectStatLog(repoPath, since);
  const userPrompt = [
    `Project: ${context.projectName || basename(repoPath)}`,
    `Branch: ${context.branch || 'main'}`,
    `Commits: ${(context.commits || []).map((c) => `${c.sha} ${c.subject}`).join('; ')}`,
    statLog ? `Git log --stat:\n${statLog}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  if (dryRun) {
    return { ok: true, dryRun: true, provider: cfg.provider, model: cfg.model };
  }

  try {
    let url = cfg.endpoint;
    const headers = { 'Content-Type': 'application/json' };
    let body;
    if (cfg.protocol === 'anthropic') {
      headers['x-api-key'] = cfg.apiKey;
      headers['anthropic-version'] = '2023-06-01';
      body = JSON.stringify({ model: cfg.model, max_tokens: 900, system: systemPrompt, messages: [{ role: 'user', content: userPrompt }] });
    } else if (cfg.protocol === 'gemini') {
      url = cfg.endpoint.replace('{model}', encodeURIComponent(cfg.model));
      headers['x-goog-api-key'] = cfg.apiKey;
      body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }] });
    } else {
      headers.Authorization = `Bearer ${cfg.apiKey}`;
      body = JSON.stringify({ model: cfg.model, temperature: 0.3, messages: [{ role: 'system', content: systemPrompt }, { role: 'user', content: userPrompt }] });
    }

    const res = await fetchImpl(url, { method: 'POST', headers, body });
    if (!res.ok) return { ok: false, reason: `HTTP_${res.status}`, provider: cfg.provider, model: cfg.model };
    const json = await res.json();
    const raw =
      cfg.protocol === 'anthropic'
        ? json?.content?.[0]?.text || ''
        : cfg.protocol === 'gemini'
          ? json?.candidates?.[0]?.content?.parts?.[0]?.text || ''
          : json?.choices?.[0]?.message?.content || '';
    const summary = parseSummaryJson(raw);
    if (!summary) return { ok: false, reason: 'INVALID_JSON', provider: cfg.provider, model: cfg.model };
    return { ok: true, provider: cfg.provider, model: cfg.model, summary };
  } catch (err) {
    return { ok: false, reason: 'REQUEST_ERROR', message: err.message, provider: cfg.provider, model: cfg.model };
  }
}
