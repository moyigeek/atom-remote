import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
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

  // ── Install with fallback: remote download → local download + SCP ──

  private async installServer(
    ssh: SSHConnection,
    platform: PlatformInfo,
    tag: string,
    commitDir: string,
    basePath: string,
  ): Promise<void> {
    const arch = platform.rehArch;
    const filename = 'vscodium-reh-linux-' + arch + '-' + tag + '.tar.gz';
    const url = 'https://github.com/VSCodium/vscodium/releases/download/'
      + tag + '/' + filename;

    const remoteTmpDir = '/tmp/atom-remote-install';
    const remoteArchive = remoteTmpDir + '/' + filename;
    const installDir = basePath + '/tmp_install';

    // Phase 1: ensure directories exist
    await ssh.exec('mkdir -p ' + remoteTmpDir + ' && mkdir -p ' + basePath + '/bin && rm -rf ' + installDir, 10000);

    // Phase 2: try remote download
    const remoteOk = await this.tryRemoteDownload(ssh, url, remoteArchive);
    if (remoteOk) {
      this.logger.info('Remote download succeeded');
      await this.extractOnRemote(ssh, remoteArchive, installDir, commitDir);
      return;
    }

    // Phase 3: fallback to local download + SCP
    this.logger.info('Remote download failed, falling back to local download + SCP');
    let localArchive: string | undefined;
    try {
      localArchive = await this.downloadLocally(url, filename);
      this.logger.info('Local download complete: ' + localArchive);

      this.logger.info('Uploading via SFTP to ' + remoteArchive);
      await ssh.sftpPut(localArchive, remoteArchive);

      await this.extractOnRemote(ssh, remoteArchive, installDir, commitDir);
    } finally {
      if (localArchive) {
        try { fs.unlinkSync(localArchive); } catch {}
      }
    }
  }

  private async tryRemoteDownload(ssh: SSHConnection, url: string, dest: string): Promise<boolean> {
    try {
      this.logger.info('Attempting remote download: ' + url);
      // Try curl first, then wget
      const cmd = '(curl -fsSL "' + url + '" -o "' + dest + '" 2>/dev/null) || (wget -q "' + url + '" -O "' + dest + '" 2>/dev/null)';
      await ssh.exec(cmd, 120000);
      const { stdout } = await ssh.exec('stat -c%s "' + dest + '" 2>/dev/null || echo 0', 5000);
      const size = parseInt(stdout.trim(), 10);
      if (size > 10000) {
        this.logger.info('Remote download OK, size=' + size);
        return true;
      }
      this.logger.warn('Remote download file too small: ' + size);
      return false;
    } catch (err) {
      this.logger.warn('Remote download failed: ' + err);
      return false;
    }
  }

  private async downloadLocally(url: string, filename: string): Promise<string> {
    const tmpDir = path.join(os.tmpdir(), 'atom-remote-dl');
    try { fs.mkdirSync(tmpDir, { recursive: true }); } catch {}
    const dest = path.join(tmpDir, filename);
    this.logger.info('Downloading locally: ' + url);

    const response = await fetch(url);
    if (!response.ok) {
      throw new Error('Download failed: HTTP ' + response.status + ' ' + response.statusText);
    }

    const buffer = Buffer.from(await response.arrayBuffer());
    fs.writeFileSync(dest, buffer);
    this.logger.info('Local download: ' + dest + ' (' + buffer.length + ' bytes)');
    return dest;
  }

  private async extractOnRemote(
    ssh: SSHConnection,
    archive: string,
    installDir: string,
    commitDir: string,
  ): Promise<void> {
    this.logger.info('Extracting on remote...');

    await ssh.exec('mkdir -p ' + installDir, 10000);
    this.logger.info('Directory created');

    await ssh.exec('tar -xzf ' + archive + ' -C ' + installDir + ' --strip-components=1', 60000);
    this.logger.info('Archive extracted');

    await ssh.exec('rm -f ' + archive, 5000);
    this.logger.info('Archive cleaned up');

    const { stdout } = await ssh.exec(
      'test -f ' + installDir + '/bin/codium-server && echo OK || echo MISSING', 5000,
    );
    if (!stdout.includes('OK')) {
      await ssh.exec('rm -rf ' + installDir, 5000);
      throw new Error('Extraction failed: codium-server binary not found after extraction');
    }
    this.logger.info('Binary verified');

    await ssh.exec('mv ' + installDir + ' ' + commitDir, 10000);
    this.logger.info('Moved to ' + commitDir);
  }

  // ── Version patching ──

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

  // ── Status checks ──

  private async checkInstallStatus(ssh: SSHConnection, commitDir: string): Promise<boolean> {
    try {
      const { stdout } = await ssh.exec('test -f ' + commitDir + '/bin/codium-server && echo "EXISTS"');
      return !stdout.includes('EXISTS');
    } catch {
      return true;
    }
  }

  // ── Server lifecycle ──

  private async startServer(ssh: SSHConnection, serverPath: string): Promise<ServerInstallResult> {
    const logFile = serverPath + '/server.log';
    const pidFile = serverPath + '/server.pid';
    const tokenFile = '/tmp/atom-remote-token-' + process.pid;

    // Generate token in TypeScript
    const { randomUUID } = await import('crypto');
    const connectionToken = randomUUID().replace(/-/g, '');

    // Write token to remote
    await ssh.exec('echo "' + connectionToken + '" > ' + tokenFile, 5000);
    this.logger.info('Token written');

    // Start server in background (single shell session for PID capture)
    const startScript = [
      'cd ' + serverPath,
      'kill $(cat ' + pidFile + ') 2>/dev/null || true',
      'nohup ./bin/codium-server --start-server --host=127.0.0.1 --port=0 --connection-token-file ' + tokenFile + ' --telemetry-level off --accept-server-license-terms > ' + logFile + ' 2>&1 &',
      'echo $!',
    ].join('\n');

    const { stdout } = await ssh.exec(startScript, 15000);
    const pid = parseInt(stdout.trim(), 10) || 0;
    this.logger.info('Server started, PID=' + pid);

    // Save PID to remote file
    try {
      await ssh.exec('echo ' + pid + ' > ' + pidFile, 5000);
    } catch {}

    // Poll for server ready (TypeScript loop, each iteration reads log via SSH)
    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));

      try {
        const { stdout: log } = await ssh.exec(
          'grep -o "127.0.0.1:[0-9]*" ' + logFile + ' | grep -o "[0-9]*$" || grep -o "listening on [0-9]*" ' + logFile + ' | grep -o "[0-9]*$" || echo ""',
          5000,
        );
        const match = log.match(/(\d+)/);
        if (match) {
          const port = parseInt(match[1], 10);
          this.logger.info('Server ready on port ' + port);
          return { serverPath, port, connectionToken, pid };
        }
      } catch {
        // log not ready yet
      }

      this.logger.debug('Waiting for server... attempt ' + (i + 1));
    }

    // Timeout - read log for diagnostics
    let logOutput = '';
    try {
      const { stdout: log } = await ssh.exec('cat ' + logFile + ' 2>/dev/null || true', 5000);
      logOutput = log;
    } catch {}
    throw new Error('Server start timeout after 20s. Log: ' + logOutput.slice(0, 500));
  }
}
