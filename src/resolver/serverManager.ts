import { SSHConnection } from '../ssh/connection';
import { Logger } from '../utils/logger';
import { PlatformInfo } from './platform';

export interface ServerInstallResult {
  serverPath: string;
  port: number;
  connectionToken: string;
  pid: number;
}

export class ServerManager {
  private logger: Logger;
  private localCommit: string;

  constructor(logger: Logger, localCommit: string) {
    this.logger = logger;
    this.localCommit = localCommit;
  }

  async ensureServer(ssh: SSHConnection, platform: PlatformInfo, tag: string): Promise<ServerInstallResult> {
    const basePath = '$HOME/.vscodium-server';
    const commitDir = basePath + '/bin/' + tag;

    const needsInstall = await this.checkInstallStatus(ssh, commitDir);
    if (needsInstall) {
      this.logger.info('Server not found, installing...');
      await this.installServer(ssh, platform, tag, commitDir, basePath);
    } else {
      this.logger.info('Server already installed at ' + commitDir);
    }

    await this.patchVersion(ssh, commitDir);
    return await this.startServer(ssh, commitDir);
  }

  private async patchVersion(ssh: SSHConnection, serverPath: string): Promise<void> {
    try {
      this.logger.info('Patching server commit to: ' + this.localCommit);
      const cmd = 'sed -i \'s/"commit": *"[^"]*"/"commit": "' + this.localCommit + '"/\' '
        + serverPath + '/product.json';
      await ssh.exec(cmd, 10000);
      this.logger.info('Version patched');
    } catch (err) {
      this.logger.warn('Version patch failed: ' + err);
    }
  }

  private async checkInstallStatus(ssh: SSHConnection, commitDir: string): Promise<boolean> {
    try {
      const { stdout } = await ssh.exec('test -f ' + commitDir + '/bin/codium-server && echo "EXISTS"');
      return !stdout.includes('EXISTS');
    } catch {
      return true;
    }
  }

  private async installServer(ssh: SSHConnection, platform: PlatformInfo, tag: string, commitDir: string, basePath: string): Promise<void> {
    const arch = platform.rehArch;
    const url = 'https://github.com/VSCodium/vscodium/releases/download/'
      + tag + '/vscodium-reh-linux-' + arch + '-' + tag + '.tar.gz';

    const installDir = basePath + '/tmp_install';
    const script = [
      'set -e',
      'INSTALL_DIR="' + installDir + '"',
      'COMMIT_DIR="' + commitDir + '"',
      'URL="' + url + '"',
      'BASE="' + basePath + '"',
      'mkdir -p "$INSTALL_DIR"',
      'mkdir -p "$BASE/bin"',
      '',
      'download_and_extract() {',
      '  local dlurl="$1"',
      '  if command -v curl >/dev/null 2>&1; then',
      '    curl -fsSL "$dlurl" | tar -xz -C "$INSTALL_DIR" --strip-components=1 2>/dev/null && return 0',
      '  fi',
      '  if command -v wget >/dev/null 2>&1; then',
      '    wget -qO- "$dlurl" | tar -xz -C "$INSTALL_DIR" --strip-components=1 2>/dev/null && return 0',
      '  fi',
      '  return 1',
      '}',
      '',
      'if download_and_extract "$URL"; then',
      '  : ok',
      'else',
      '  echo "DOWNLOAD_FAILED"',
      '  exit 1',
      'fi',
      '',
      'if [ -f "$INSTALL_DIR/bin/codium-server" ]; then',
      '  mv "$INSTALL_DIR" "$COMMIT_DIR"',
      '  echo "INSTALL_OK"',
      'else',
      '  echo "INSTALL_FAILED"',
      '  rm -rf "$INSTALL_DIR"',
      '  exit 1',
      'fi',
    ].join('\n');

    this.logger.info('Installing server from ' + url);
    await ssh.exec(script, 300000);
  }

  private async startServer(ssh: SSHConnection, serverPath: string): Promise<ServerInstallResult> {
    const tokenFile = serverPath + '/.connection-token-$$';
    const logFile = serverPath + '/server.log';
    const pidFile = serverPath + '/server.pid';

    const startScript = [
      'set -e',
      'cd "' + serverPath + '"',
      'kill $(cat "' + pidFile + '") 2>/dev/null || true',
      'TOKEN=$(cat /dev/urandom | tr -dc "a-f0-9" | head -c32 2>/dev/null || echo "token-$$-$(date +%s)")',
      'echo "$TOKEN" > "' + tokenFile + '"',
      'nohup ./bin/codium-server \\',
      '  --start-server \\',
      '  --host=127.0.0.1 \\',
      '  --port=0 \\',
      '  --connection-token-file "' + tokenFile + '" \\',
      '  --telemetry-level off \\',
      '  --accept-server-license-terms \\',
      '  > "' + logFile + '" 2>&1 &',
      'SERVER_PID=$!',
      'echo "$SERVER_PID" > "' + pidFile + '"',
      'echo "PID=$SERVER_PID"',
      'for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do',
      '  if grep -q "bound to" "' + logFile + '" 2>/dev/null; then',
      '    PORT=$(grep -o "127.0.0.1:[0-9]*" "' + logFile + '" | grep -o "[0-9]*$" | head -1)',
      '    echo "PORT=$PORT"',
      '    echo "TOKEN=$TOKEN"',
      '    exit 0',
      '  fi',
      '  sleep 1',
      'done',
      'echo "TIMEOUT"',
      'cat "' + logFile + '" | tail -20',
      'exit 1',
    ].join('\n');

    try {
      const { stdout } = await ssh.exec(startScript, 30000);
      this.logger.debug('Server start stdout: ' + stdout);

      const pid = parseInt((stdout.match(/PID=(\d+)/) || [])[1] || '0', 10);
      const port = parseInt((stdout.match(/PORT=(\d+)/) || [])[1] || '8000', 10);
      const connectionToken = (stdout.match(/TOKEN=([a-f0-9]+)/) || [])[1] || '';

      if (!connectionToken) {
        throw new Error('Failed to get connection token: ' + stdout);
      }

      return { serverPath, port, connectionToken, pid };
    } catch (err) {
      this.logger.error('Failed to start server: ' + err);
      try {
        const { stdout: logs } = await ssh.exec('cat ' + logFile + ' 2>/dev/null || true', 5000);
        this.logger.error('Server logs: ' + logs);
      } catch {}
      throw err;
    }
  }
}
