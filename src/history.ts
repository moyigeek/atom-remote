import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const HISTORY_FILE = path.join(os.homedir(), '.local', 'share', 'atom-remote', 'history.json');

interface HistoryData {
  [host: string]: string[];
}

function readHistory(): HistoryData {
  try {
    return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function writeHistory(data: HistoryData): void {
  try {
    fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
    fs.writeFileSync(HISTORY_FILE, JSON.stringify(data, null, 2));
  } catch { /* ignore */ }
}

export class RemoteLocationHistory {
  getHistory(host: string): string[] {
    return readHistory()[host] || [];
  }

  getAll(): HistoryData {
    return readHistory();
  }

  async addLocation(host: string, locPath: string): Promise<void> {
    const all = readHistory();
    if (!all[host]) {all[host] = [];}
    if (!all[host].includes(locPath)) {
      all[host].unshift(locPath);
      if (all[host].length > 20) {all[host] = all[host].slice(0, 20);}
    } else {
      const idx = all[host].indexOf(locPath);
      all[host].splice(idx, 1);
      all[host].unshift(locPath);
    }
    writeHistory(all);
  }

  async removeLocation(host: string, locPath: string): Promise<void> {
    const all = readHistory();
    if (all[host]) {
      all[host] = all[host].filter((p: string) => p !== locPath);
      if (all[host].length === 0) {delete all[host];}
    }
    writeHistory(all);
  }

  async clearHost(host: string): Promise<void> {
    const all = readHistory();
    delete all[host];
    writeHistory(all);
  }
}
