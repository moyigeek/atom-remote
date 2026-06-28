import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { Logger } from '../utils/logger';
import { SSHConnection } from '../ssh/connection';
import { parseAuthority } from '../ssh/destination';
import { resolveSSHConfig, setResolveInProgress } from '../ssh/config';
import { ServerManager } from './serverManager';
import { VersionResolver } from './versionResolver';
import { mapPlatform } from './platform';
import { findFreePort } from '../utils/ports';

function dlog(msg: string) {
  try { fs.appendFileSync('/tmp/atom-remote-resolve.log', new Date().toISOString() + ' ' + msg + '\n'); } catch {}
}

function getLocalCommit(): string {
  const paths = [
    '/usr/lib/code/product.json',
    '/usr/share/code-oss/product.json',
    '/snap/code/current/usr/share/code-oss/product.json',
    path.join(vscode.env.appRoot || '', 'product.json'),
  ];
  for (const p of paths) {
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8')).commit;
    } catch {}
  }
  return 'unknown';
}

export class AtomRemoteResolver implements vscode.RemoteAuthorityResolver {
  private logger: Logger;
  private serverManager: ServerManager;
  private versionResolver: VersionResolver;

  constructor(logger: Logger) {
    this.logger = logger;
    const localCommit = getLocalCommit();
    this.logger.info('Local commit: ' + localCommit);
    this.serverManager = new ServerManager(logger, localCommit);
    this.versionResolver = new VersionResolver(logger);
  }

  async resolve(authority: string, context: vscode.RemoteAuthorityResolverContext): Promise<vscode.ResolverResult> {
    dlog('resolve() called: authority=' + authority);
    this.logger.info('=== RESOLVE START ===');
    this.logger.info('authority: ' + authority);
    this.logger.info('resolveAttempt: ' + context.resolveAttempt);

    try {
      const result = await this.doResolve(authority, context);
      this.logger.info('=== RESOLVE SUCCESS ===');
      this.logger.info('host=' + result.host + ' port=' + result.port + ' token=' + (result as any).connectionToken);
      dlog('resolve SUCCESS: host=' + result.host + ' port=' + result.port);
      return result;
    } catch (err) {
      this.logger.error('=== RESOLVE FAILED ===');
      this.logger.error(String(err));
      dlog('resolve FAILED: ' + String(err));
      throw err;
    } finally {
      setResolveInProgress(false);
    }
  }

  private async doResolve(authority: string, _context: vscode.RemoteAuthorityResolverContext): Promise<vscode.ResolverResult> {
    setResolveInProgress(true);
    const dest = parseAuthority(authority);
    this.logger.info('Destination: ' + JSON.stringify(dest));

    this.logger.info('Reading SSH config...');
    const sshConfig = await resolveSSHConfig(dest);
    this.logger.info('SSH target: ' + sshConfig.user + '@' + sshConfig.hostName + ':' + sshConfig.port
      + ' | keys: ' + (sshConfig.identityFile?.length || 0));

    const ssh = new SSHConnection(this.logger);

    this.logger.info('Connecting SSH...');
    dlog('connecting SSH to ' + sshConfig.hostName + ':' + sshConfig.port + ' as ' + sshConfig.user);

    const promptPassword = async (): Promise<string | undefined> => {
      const pwd = await vscode.window.showInputBox({
        prompt: 'SSH password for ' + sshConfig.user + '@' + sshConfig.hostName,
        password: true,
        ignoreFocusOut: true,
        placeHolder: 'Enter SSH password',
      });
      return pwd || undefined;
    };

    try {
      await ssh.connect(sshConfig, promptPassword);
    } catch (err) {
      this.logger.error('SSH connection failed: ' + err);
      dlog('SSH connection FAILED: ' + err);
      throw err;
    }
    this.logger.info('SSH connected OK');

    this.logger.info('Detecting remote platform...');
    const arch = await ssh.getArch();
    const osName = await ssh.getOS();
    this.logger.info('Remote: ' + osName + ' ' + arch);

    let platform;
    try {
      platform = mapPlatform(osName, arch);
    } catch (err) {
      this.logger.error('Unsupported platform: ' + err);
      throw err;
    }
    this.logger.info('REH arch: ' + platform.rehArch);

    this.logger.info('Fetching latest VSCodium release tag...');
    const tag = await this.versionResolver.getLatestTag();
    this.logger.info('Using tag: ' + tag);

    this.logger.info('Server installation/start...');
    const serverInfo = await this.serverManager.ensureServer(ssh, platform, tag);
    this.logger.info('Server: port=' + serverInfo.port + ' pid=' + serverInfo.pid);

    this.logger.info('Finding free local port...');
    const localPort = await findFreePort();
    this.logger.info('Local port: ' + localPort);

    this.logger.info('Creating SSH tunnel...');
    dlog('creating tunnel localhost:' + localPort + ' -> 127.0.0.1:' + serverInfo.port);
    await ssh.forwardOut(localPort, '127.0.0.1', serverInfo.port);
    this.logger.info('Tunnel created');

    const env: Record<string, string | null> = {
      ATOM_REMOTE_HOST: sshConfig.hostName,
      ATOM_REMOTE_ARCH: arch,
    };

    const result = new vscode.ResolvedAuthority('127.0.0.1', localPort, serverInfo.connectionToken) as vscode.ResolverResult;
    result.extensionHostEnv = env;

    setResolveInProgress(false);
    dlog('returning ResolvedAuthority');
    return result;
  }
}
