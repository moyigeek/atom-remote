import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const CONFIG_DIRS: Record<string, string> = {
  'Code - OSS': 'Code - OSS',
  'VSCodium': 'VSCodium',
  'VSCodium-Insiders': 'VSCodium-Insiders',
  'Visual Studio Code': 'Code',
  'Visual Studio Code - Insiders': 'Code - Insiders',
};

export function getArgvPath(appName: string): string | null {
  for (const [name, dir] of Object.entries(CONFIG_DIRS)) {
    if (appName.includes(name) || appName === name) {
      return path.join(os.homedir(), '.config', dir, 'User', 'argv.json');
    }
  }

  const commonPaths = [
    path.join(os.homedir(), '.config', 'Code - OSS', 'User', 'argv.json'),
    path.join(os.homedir(), '.config', 'Code', 'User', 'argv.json'),
    path.join(os.homedir(), '.config', 'VSCodium', 'User', 'argv.json'),
  ];
  for (const p of commonPaths) {
    if (fs.existsSync(p)) {
      return p;
    }
  }
  return null;
}

export function getEnableProposedApiNote(appName: string): string {
  const argvPath = getArgvPath(appName);
  if (argvPath) {
    return `Add to ${argvPath}:\n  "enable-proposed-api": ["atom-remote"]`;
  }
  return 'Add "enable-proposed-api": ["atom-remote"]\nto argv.json (Help → Toggle Developer Tools → argv.json)';
}
