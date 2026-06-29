import { Client, ClientChannel, ConnectConfig } from 'ssh2';
import * as vscode from 'vscode';
import * as net from 'net';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Logger } from '../utils/logger';
import { ResolvedHostConfig } from './config';

function findDefaultKeys(): string[] {
  const home = os.homedir();
  const sshDir = path.join(home, '.ssh');
  const names = [
    'id_ed25519_atom_remote',
    'id_ed25519',
    'id_ecdsa',
    'id_ecdsa_sk',
    'id_ed25519_sk',
    'id_rsa',
    'id_dsa',
    'id_xmss',
    'identity',
  ];
  return names
    .map(n => path.join(sshDir, n))
    .filter(p => { try { return fs.statSync(p).isFile(); } catch { return false; } });
}

interface SessionState {
  password: string | undefined;
  passwordAttempts: number;
}

export class SSHConnection {
  private client: Client;
  private logger: Logger;
  private connected = false;
  private sessionState: SessionState = { password: undefined, passwordAttempts: 0 };

  constructor(logger: Logger) {
    this.client = new Client();
    this.logger = logger;
  }

  async connect(config: ResolvedHostConfig, promptPassword?: () => Promise<string | undefined>): Promise<void> {
    return new Promise((resolve, reject) => {
      const connectConfig: ConnectConfig = {
        host: config.hostName,
        port: config.port,
        username: config.user,
        keepaliveInterval: 10000,
        keepaliveCountMax: 3,
        readyTimeout: config.connectTimeout ? config.connectTimeout * 1000 : 20000,
        strictVendor: true,
      };

      const keys: string[] = [];
      if (config.identityFile && config.identityFile.length > 0) {
        for (const f of config.identityFile) {
          try { keys.push(fs.readFileSync(f, 'utf8')); } catch {
            this.logger.warn('Cannot read identity file: ' + f);
          }
        }
      }

      if (keys.length === 0) {
        const defaultKeyPaths = findDefaultKeys();
        for (const p of defaultKeyPaths) {
          try {
            keys.push(fs.readFileSync(p, 'utf8'));
            this.logger.info('Using default SSH key: ' + p);
          } catch { /* skip */ }
        }
      }

      if (keys.length > 0) {
        connectConfig.privateKey = keys[0];
      }

      const agentSock = process.env.SSH_AUTH_SOCK;
      if (agentSock) {
        connectConfig.agent = agentSock;
      }

      if (config.password) {
        this.sessionState.password = config.password;
      }

      connectConfig.tryKeyboard = true;

      this.client.on('ready', () => {
        this.connected = true;
        this.logger.info('SSH connected to ' + config.user + '@' + config.hostName + ':' + config.port);
        resolve();
      });

      this.client.on('error', (err) => {
        this.logger.error('SSH error: ' + err.message);
        reject(err);
      });

      this.client.on('close', () => {
        this.connected = false;
      });

      this.client.on('end', () => {
        this.connected = false;
      });

      this.client.on('keyboard-interactive', (_name, _instructions, _lang, _prompts, finish) => {
        this.logger.info('SSH keyboard-interactive auth requested');
        if (this.sessionState.password && this.sessionState.passwordAttempts < 3) {
          this.sessionState.passwordAttempts++;
          finish([this.sessionState.password]);
        } else if (promptPassword) {
          promptPassword().then(pwd => {
            if (pwd) {
              this.sessionState.password = pwd;
              this.sessionState.passwordAttempts = 1;
              finish([pwd]);
            } else {
              finish([]);
            }
          });
        } else {
          finish([]);
        }
      });

      this.logger.info('Connecting SSH to ' + config.user + '@' + config.hostName + ':' + config.port
        + ' (keys: ' + keys.length + ', agent: ' + !!agentSock + ')');
      this.client.connect(connectConfig);
    });
  }

  async exec(command: string, timeoutMs = 120000): Promise<{ stdout: string; stderr: string }> {
    if (!this.connected) {throw new Error('Not connected');}

    return new Promise((resolve, reject) => {
      this.client.exec(command, (err, channel) => {
        if (err) { reject(err); return; }

        const stream = channel as ClientChannel;
        let stdout = '';
        let stderr = '';

        stream.on('data', (data: Buffer | string) => { stdout += data.toString(); });
        stream.stderr.on('data', (data: Buffer | string) => { stderr += data.toString(); });

        const timer = setTimeout(() => {
          stream.close();
          reject(new Error('Command timed out after ' + timeoutMs + 'ms'));
        }, timeoutMs);

        stream.on('close', (code: number | null) => {
          clearTimeout(timer);
          if (code !== 0 && code !== null) {
            reject(new Error('Exit code ' + code + ': ' + (stderr || stdout)));
          } else {
            resolve({ stdout, stderr });
          }
        });

        stream.on('error', (e: Error) => {
          clearTimeout(timer);
          reject(e);
        });
      });
    });
  }

  async sftpPut(localPath: string, remotePath: string): Promise<void> {
    const localData = fs.readFileSync(localPath);
    return new Promise((resolve, reject) => {
      this.client.sftp((err, sftp) => {
        if (err) { reject(err); return; }
        const writeStream = sftp.createWriteStream(remotePath);
        writeStream.on('error', (e: Error) => { sftp.end(); reject(e); });
        writeStream.on('close', () => { sftp.end(); resolve(); });
        writeStream.end(localData);
      });
    });
  }

  async forwardOut(localPort: number, remoteHost: string, remotePort: number): Promise<net.Server> {
    return new Promise((resolve, reject) => {
      const server = net.createServer((localSocket) => {
        this.client.forwardOut('127.0.0.1', localPort, remoteHost, remotePort, (err, channel) => {
          if (err) {
            this.logger.error('forwardOut error: ' + err.message);
            localSocket.destroy();
            return;
          }
          const stream = channel as ClientChannel;
          localSocket.pipe(stream);
          stream.pipe(localSocket);
        });
      });

      server.on('error', reject);
      server.listen(localPort, '127.0.0.1', () => {
        this.logger.info('Tunnel: localhost:' + localPort + ' -> ' + remoteHost + ':' + remotePort);
        resolve(server);
      });
    });
  }

  async getArch(): Promise<string> {
    const { stdout } = await this.exec('uname -m');
    return stdout.trim();
  }

  async getOS(): Promise<string> {
    const { stdout } = await this.exec('uname -s');
    return stdout.trim();
  }

  isConnected(): boolean { return this.connected; }

  dispose() {
    if (this.connected) { this.client.end(); this.connected = false; }
  }
}
