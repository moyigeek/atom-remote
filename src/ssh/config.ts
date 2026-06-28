import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import SSHConfig, { parse as parseSSHConfig, Directive } from 'ssh-config';
import { glob } from 'glob';
import { SshDestination } from './destination';

export interface ResolvedHostConfig {
  hostName: string;
  port: number;
  user: string;
  identityFile?: string[];
  password?: string;
  proxyJump?: string;
  proxyCommand?: string;
  strictHostKeyChecking?: boolean;
  knownHostsFile?: string;
  connectTimeout?: number;
}

function isHostSection(line: any): boolean {
  return line.type === SSHConfig.DIRECTIVE
    && line.param === 'Host'
    && !!line.value
    && !!(line as any).config;
}

function isIncludeDirective(line: any): boolean {
  return line.type === SSHConfig.DIRECTIVE
    && line.param === 'Include'
    && !!line.value;
}

const PROP_MAP: Record<string, string> = {
  host: 'Host',
  hostname: 'HostName',
  user: 'User',
  port: 'Port',
  identityfile: 'IdentityFile',
  identityagent: 'IdentityAgent',
  identitiesonly: 'IdentitiesOnly',
  proxyjump: 'ProxyJump',
  proxycommand: 'ProxyCommand',
  include: 'Include',
  stricthostkeychecking: 'StrictHostKeyChecking',
  userknownhostsfile: 'UserKnownHostsFile',
  connecttimeout: 'ConnectTimeout',
  forwardagent: 'ForwardAgent',
  preferredauthentications: 'PreferredAuthentications',
};

function normalizeConfig(config: any): any {
  for (const line of config) {
    if (line.type === SSHConfig.DIRECTIVE) {
      const lower = (line.param as string).toLowerCase();
      if (PROP_MAP[lower]) {line.param = PROP_MAP[lower];}
    }
    if (isHostSection(line)) {normalizeConfig((line as any).config);}
  }
  return config;
}

async function parseFile(filePath: string): Promise<any> {
  try {
    const content = (await fs.promises.readFile(filePath, 'utf8')).trim();
    return normalizeConfig(parseSSHConfig(content));
  } catch {
    return parseSSHConfig('');
  }
}

function expandPath(p: string): string {
  return p.replace(/^~/, os.homedir());
}

async function resolveIncludes(config: any, baseDir: string): Promise<any> {
  const result = parseSSHConfig('');
  for (let i = 0; i < config.length; i++) {
    const line = config[i];
    if (isIncludeDirective(line)) {
      const patterns = (line.value as string).split(/[\s,]+/).filter(Boolean);
      for (const pattern of patterns) {
        const absPattern = path.isAbsolute(pattern) ? pattern : path.join(baseDir, pattern);
        const matched = await glob(expandPath(absPattern), { dot: true });
        for (const file of matched.sort()) {
          const included = normalizeConfig(await parseFile(file));
          const resolved = await resolveIncludes(included, path.dirname(file));
          for (const l of resolved) {result.push(l);}
        }
      }
    } else {
      result.push(line);
    }
  }
  return result;
}

let cachedConfig: any = null;
let cachedConfigTime = 0;

async function loadFullConfig(): Promise<any> {
  const userConfigPath = path.join(os.homedir(), '.ssh', 'config');
  const systemConfigPath = '/etc/ssh/ssh_config';

  const userConfig = normalizeConfig(await parseFile(userConfigPath));
  const userResolved = await resolveIncludes(userConfig, path.dirname(userConfigPath));

  const systemConfig = normalizeConfig(await parseFile(systemConfigPath));
  const systemResolved = await resolveIncludes(systemConfig, path.dirname(systemConfigPath));

  const merged = parseSSHConfig('');
  for (const l of userResolved) {merged.push(l);}
  for (const l of systemResolved) {merged.push(l);}

  return merged;
}

async function getConfig(): Promise<any> {
  const configPath = path.join(os.homedir(), '.ssh', 'config');
  try {
    const mtime = (await fs.promises.stat(configPath)).mtimeMs;
    if (cachedConfig && cachedConfigTime === mtime) {return cachedConfig;}
    cachedConfig = await loadFullConfig();
    cachedConfigTime = mtime;
    return cachedConfig;
  } catch {
    if (!cachedConfig) {cachedConfig = await loadFullConfig();}
    return cachedConfig;
  }
}

export async function resolveSSHConfig(dest: SshDestination, password?: string): Promise<ResolvedHostConfig> {
  const config = await getConfig();
  const raw = config.compute(dest.host) as Record<string, string | string[] | undefined>;

  const hostName = typeof raw.HostName === 'string' ? raw.HostName : dest.host;
  const port = dest.port || (raw.Port ? parseInt(String(raw.Port), 10) : 22);
  const user = dest.user || (typeof raw.User === 'string' ? raw.User : undefined) || os.userInfo().username;

  const rawIdentityFile = raw.IdentityFile;
  let identityFile: string[] | undefined;
  if (rawIdentityFile) {
    const files = Array.isArray(rawIdentityFile) ? rawIdentityFile : [rawIdentityFile];
    identityFile = files.map(f => expandPath(String(f)));
  }

  return {
    hostName,
    port,
    user,
    identityFile,
    password: password || undefined,
    proxyJump: typeof raw.ProxyJump === 'string' ? raw.ProxyJump : undefined,
    proxyCommand: typeof raw.ProxyCommand === 'string' ? raw.ProxyCommand : undefined,
    strictHostKeyChecking: raw.StrictHostKeyChecking === 'yes',
    knownHostsFile: typeof raw.UserKnownHostsFile === 'string' ? expandPath(raw.UserKnownHostsFile) : undefined,
    connectTimeout: raw.ConnectTimeout ? parseInt(String(raw.ConnectTimeout), 10) : undefined,
  };
}

export async function listSSHHosts(): Promise<string[]> {
  // Only read user config for listing hosts (exclude system SSH config)
  const userConfigPath = path.join(os.homedir(), '.ssh', 'config');
  const userConfig = normalizeConfig(await parseFile(userConfigPath));
  const userResolved = await resolveIncludes(userConfig, path.dirname(userConfigPath));

  const hosts = new Set<string>();

  for (const line of userResolved) {
    if (isHostSection(line)) {
      const value = Array.isArray(line.value) ? line.value[0].val : line.value;
      const strVal = String(value);
      const isPattern = /^!/.test(strVal) || /[?*]/.test(strVal);
      if (!isPattern) {hosts.add(strVal);}
    }
  }

  return [...hosts].sort();
}

export async function addHostToConfig(host: string, hostName: string, user: string, port?: number): Promise<void> {
  const configPath = path.join(os.homedir(), '.ssh', 'config');

  let content = '';
  try { content = await fs.promises.readFile(configPath, 'utf8'); } catch {}

  let entry = `\n\nHost ${host}\n    HostName ${hostName}`;
  if (user) {entry += `\n    User ${user}`;}
  if (port && port !== 22) {entry += `\n    Port ${port}`;}

  await fs.promises.appendFile(configPath, entry);
  cachedConfig = null;
}

let watchTimer: NodeJS.Timeout | null = null;
let resolveInProgress = false;

export function setResolveInProgress(v: boolean) {
  resolveInProgress = v;
}

export function watchSSHConfig(callback: () => void): fs.FSWatcher {
  const configPath = path.join(os.homedir(), '.ssh', 'config');

  const debouncedCallback = () => {
    if (resolveInProgress) {return;}
    cachedConfig = null;
    if (watchTimer) {clearTimeout(watchTimer);}
    watchTimer = setTimeout(() => callback(), 500);
  };

  // Use polling to avoid inotify issues during remote resolve
  const interval = setInterval(() => {
    if (resolveInProgress) {return;}
    const p = path.join(os.homedir(), '.ssh', 'config');
    try {
      const mtime = fs.statSync(p).mtimeMs;
      if (cachedConfigTime !== mtime) {
        cachedConfig = null;
        cachedConfigTime = mtime;
        callback();
      }
    } catch { /* ignore */ }
  }, 2000);

  return { close: () => clearInterval(interval) } as any;
}
