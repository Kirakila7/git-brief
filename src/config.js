import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { SUPPORTED_REPORT_CHANNELS, SUPPORTED_REPORT_TEMPLATES } from './work-report.js';

export const SUPPORTED_AI_PROVIDERS = [
  'auto',
  'deepseek',
  'openai',
  'gemini',
  'anthropic',
  'custom_openai',
];

export const DEFAULT_CONFIG_PATH = join(homedir(), '.git-brief', 'config.json');
export const LOCAL_CONFIG_FILENAME = '.git-brief.json';

export const DEFAULT_CONFIG = {
  outputDir: 'out',
  aiProvider: 'auto',
  aiModel: '',
  aiEndpoint: '',
  defaultReportChannel: 'feishu',
  defaultTemplate: 'daily',
  defaultAuthor: '',
  ticketBaseUrl: '',
  redactInternal: false,
  reportEndpoint: '',
  qqGroupId: '',
  qqUserId: '',
  watchDirs: '',
  watchRepos: '',
  blueskyHandle: '',
};

export const SECRET_CONFIG_KEYS = [
  'reportToken',
  'aiApiKey',
  'devtoApiKey',
  'blueskyAppPassword',
];

export const CONFIG_KEYS = [
  ...Object.keys(DEFAULT_CONFIG),
  ...SECRET_CONFIG_KEYS,
  'ghBin',
];

export function getLocalConfigPath(repoPath = process.cwd()) {
  return resolve(repoPath, LOCAL_CONFIG_FILENAME);
}

function safeReadJson(filePath) {
  if (!filePath || !existsSync(filePath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function maskSecretValue(value) {
  if (typeof value !== 'string' || !value) return value;
  if (value.length <= 6) return '***';
  return `${value.slice(0, 3)}***${value.slice(-4)}`;
}

export function maskConfigSecrets(config = {}) {
  const masked = { ...config };
  for (const key of SECRET_CONFIG_KEYS) {
    if (masked[key]) {
      masked[key] = maskSecretValue(masked[key]);
    }
  }
  return masked;
}

export function validateConfigPatch(patch = {}) {
  const errors = [];
  const normalized = {};

  for (const [key, rawValue] of Object.entries(patch)) {
    if (!CONFIG_KEYS.includes(key)) {
      errors.push(`Unknown config key "${key}". Valid keys: ${CONFIG_KEYS.join(', ')}`);
      continue;
    }

    const value = typeof rawValue === 'string' ? rawValue.trim() : rawValue;

    if (key === 'defaultReportChannel') {
      if (!SUPPORTED_REPORT_CHANNELS.includes(value)) {
        errors.push(
          `Invalid defaultReportChannel "${value}". Valid channels: ${SUPPORTED_REPORT_CHANNELS.join(', ')}`
        );
        continue;
      }
      normalized[key] = value;
      continue;
    }

    if (key === 'defaultTemplate') {
      if (!SUPPORTED_REPORT_TEMPLATES.includes(value)) {
        errors.push(
          `Invalid defaultTemplate "${value}". Valid templates: ${SUPPORTED_REPORT_TEMPLATES.join(', ')}`
        );
        continue;
      }
      normalized[key] = value;
      continue;
    }

    if (key === 'redactInternal') {
      normalized[key] = value === true || value === 'true' || value === '1';
      continue;
    }

    if (key === 'aiProvider') {
      const normalizedProvider = String(value).toLowerCase();
      if (!SUPPORTED_AI_PROVIDERS.includes(normalizedProvider)) {
        errors.push(
          `Invalid aiProvider "${value}". Valid providers: ${SUPPORTED_AI_PROVIDERS.join(', ')}`
        );
        continue;
      }
      normalized[key] = normalizedProvider;
      continue;
    }

    if (key === 'watchDirs' || key === 'watchRepos') {
      if (typeof rawValue === 'string') {
        normalized[key] = rawValue
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)
          .join(',');
        continue;
      }
      if (Array.isArray(rawValue) && rawValue.every((item) => typeof item === 'string')) {
        normalized[key] = rawValue
          .flatMap((item) => item.split(','))
          .map((item) => item.trim())
          .filter(Boolean);
        continue;
      }
      errors.push(`Invalid ${key}: must be a comma-separated string or array of path strings`);
      continue;
    }

    normalized[key] = value;
  }

  return { valid: errors.length === 0, errors, normalized };
}

export function loadConfig({
  globalPath = DEFAULT_CONFIG_PATH,
  repoPath = process.cwd(),
} = {}) {
  const globalCfg = safeReadJson(globalPath);
  const localCfg = safeReadJson(getLocalConfigPath(repoPath));
  return {
    ...DEFAULT_CONFIG,
    ...globalCfg,
    ...localCfg,
  };
}

export function inspectConfig({
  globalPath = DEFAULT_CONFIG_PATH,
  repoPath = process.cwd(),
} = {}) {
  const localPath = getLocalConfigPath(repoPath);
  const config = loadConfig({ globalPath, repoPath });
  return {
    config,
    maskedConfig: maskConfigSecrets(config),
    sources: {
      globalPath,
      globalExists: Boolean(globalPath && existsSync(globalPath)),
      localPath,
      localExists: existsSync(localPath),
    },
  };
}

export function saveConfig(
  patch = {},
  { configPath, local = false, repoPath = process.cwd(), validate = false } = {}
) {
  let effectivePatch = patch;
  if (validate) {
    const check = validateConfigPatch(patch);
    if (!check.valid) throw new Error(check.errors.join('; '));
    effectivePatch = check.normalized;
  }
  const targetPath = configPath || (local ? getLocalConfigPath(repoPath) : DEFAULT_CONFIG_PATH);
  const current = safeReadJson(targetPath);
  const next =
    local && !configPath
      ? { ...current, ...effectivePatch }
      : { ...DEFAULT_CONFIG, ...current, ...effectivePatch };
  mkdirSync(dirname(targetPath), { recursive: true });
  writeFileSync(targetPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return { configPath: targetPath, local: Boolean(local && !configPath), config: next };
}

export function resetConfig({ configPath, local = false, repoPath = process.cwd() } = {}) {
  const targetPath = configPath || (local ? getLocalConfigPath(repoPath) : DEFAULT_CONFIG_PATH);
  const existed = existsSync(targetPath);
  if (existed) rmSync(targetPath, { force: true });
  return {
    configPath: targetPath,
    local: Boolean(local && !configPath),
    existed,
    config: { ...DEFAULT_CONFIG },
  };
}
