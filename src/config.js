import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import {
  SUPPORTED_REPORT_CHANNELS,
  SUPPORTED_REPORT_LANGUAGES,
  SUPPORTED_REPORT_TEMPLATES,
} from './work-report.js';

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
  defaultLang: 'zh',
  defaultAuthor: '',
  ticketBaseUrl: '',
  redactInternal: false,
  includeAgents: false,
  agentSources: 'antigravity,dsh,claude,codex',
  reportEndpoint: '',
  qqGroupId: '',
  qqUserId: '',
  watchDirs: '',
  watchRepos: '',
  blueskyHandle: '',
  activeProfile: '',
};

export const SECRET_CONFIG_KEYS = [
  'reportToken',
  'reportSecret',
  'aiApiKey',
  'devtoApiKey',
  'blueskyAppPassword',
];

export const CONFIG_KEYS = [
  ...Object.keys(DEFAULT_CONFIG),
  ...SECRET_CONFIG_KEYS,
  'ghBin',
];

const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/;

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
  if (masked.profiles && typeof masked.profiles === 'object') {
    const cleanProfiles = {};
    for (const [name, pCfg] of Object.entries(masked.profiles)) {
      cleanProfiles[name] = maskConfigSecrets(pCfg || {});
    }
    masked.profiles = cleanProfiles;
  }
  return masked;
}

export function validateProfileName(name) {
  const clean = String(name || '').trim();
  if (!PROFILE_NAME_RE.test(clean)) {
    throw new Error(
      `Invalid profile name "${name}". Use 1-32 alphanumeric, dash, or underscore characters (e.g. "work", "oss").`
    );
  }
  return clean;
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

    if (key === 'defaultLang') {
      const cleanLang = String(value).toLowerCase();
      if (!SUPPORTED_REPORT_LANGUAGES.includes(cleanLang)) {
        errors.push(
          `Invalid defaultLang "${value}". Valid languages: ${SUPPORTED_REPORT_LANGUAGES.join(', ')}`
        );
        continue;
      }
      normalized[key] = cleanLang;
      continue;
    }

    if (key === 'redactInternal' || key === 'includeAgents') {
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
  profile = '',
} = {}) {
  const globalCfg = safeReadJson(globalPath);
  const localCfg = safeReadJson(getLocalConfigPath(repoPath));
  const { profiles = {}, ...globalBase } = globalCfg;
  const chosenProfile = String(profile || localCfg.activeProfile || globalBase.activeProfile || '').trim();
  const profileOverlay =
    chosenProfile && profiles && typeof profiles[chosenProfile] === 'object'
      ? profiles[chosenProfile]
      : {};

  return {
    ...DEFAULT_CONFIG,
    ...globalBase,
    ...profileOverlay,
    ...localCfg,
    activeProfile: chosenProfile,
  };
}

export function inspectConfig({
  globalPath = DEFAULT_CONFIG_PATH,
  repoPath = process.cwd(),
  profile = '',
} = {}) {
  const localPath = getLocalConfigPath(repoPath);
  const rawGlobal = safeReadJson(globalPath);
  const config = loadConfig({ globalPath, repoPath, profile });
  const profileNames =
    rawGlobal.profiles && typeof rawGlobal.profiles === 'object'
      ? Object.keys(rawGlobal.profiles).sort()
      : [];
  return {
    config,
    maskedConfig: maskConfigSecrets(config),
    profiles: profileNames,
    activeProfile: config.activeProfile || '',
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

export function listProfiles({ globalPath = DEFAULT_CONFIG_PATH } = {}) {
  const rawGlobal = safeReadJson(globalPath);
  const profiles = rawGlobal.profiles && typeof rawGlobal.profiles === 'object' ? rawGlobal.profiles : {};
  const activeProfile = rawGlobal.activeProfile || '';
  return {
    activeProfile,
    profiles: Object.entries(profiles)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, cfg]) => ({
        name,
        active: name === activeProfile,
        config: maskConfigSecrets(cfg || {}),
      })),
  };
}

export function saveProfile(name, patch = {}, { globalPath = DEFAULT_CONFIG_PATH, validate = true } = {}) {
  const cleanName = validateProfileName(name);
  let effectivePatch = patch;
  if (validate) {
    const check = validateConfigPatch(patch);
    if (!check.valid) throw new Error(check.errors.join('; '));
    effectivePatch = check.normalized;
  }
  const current = safeReadJson(globalPath);
  const existingProfiles = current.profiles && typeof current.profiles === 'object' ? current.profiles : {};
  const nextProfile = { ...(existingProfiles[cleanName] || {}), ...effectivePatch };
  const next = {
    ...DEFAULT_CONFIG,
    ...current,
    profiles: {
      ...existingProfiles,
      [cleanName]: nextProfile,
    },
  };
  mkdirSync(dirname(globalPath), { recursive: true });
  writeFileSync(globalPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return { configPath: globalPath, profile: cleanName, config: maskConfigSecrets(nextProfile) };
}

export function useProfile(name = '', { globalPath = DEFAULT_CONFIG_PATH } = {}) {
  const current = safeReadJson(globalPath);
  const clean = String(name || '').trim();
  if (clean) {
    validateProfileName(clean);
    const profiles = current.profiles && typeof current.profiles === 'object' ? current.profiles : {};
    if (!profiles[clean]) {
      throw new Error(`Profile "${clean}" does not exist. Create it first with \`git-brief config profile set ${clean} <key> <value>\`.`);
    }
  }
  const next = { ...DEFAULT_CONFIG, ...current, activeProfile: clean };
  mkdirSync(dirname(globalPath), { recursive: true });
  writeFileSync(globalPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return { configPath: globalPath, activeProfile: clean };
}

export function deleteProfile(name, { globalPath = DEFAULT_CONFIG_PATH } = {}) {
  const clean = validateProfileName(name);
  const current = safeReadJson(globalPath);
  const profiles = current.profiles && typeof current.profiles === 'object' ? { ...current.profiles } : {};
  const existed = Boolean(profiles[clean]);
  delete profiles[clean];
  const activeProfile = current.activeProfile === clean ? '' : current.activeProfile || '';
  const next = { ...DEFAULT_CONFIG, ...current, activeProfile, profiles };
  mkdirSync(dirname(globalPath), { recursive: true });
  writeFileSync(globalPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return { configPath: globalPath, profile: clean, existed, activeProfile };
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
