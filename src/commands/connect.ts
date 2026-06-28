import * as vscode from 'vscode';
import { listSSHHosts, resolveSSHConfig } from '../ssh/config';
import { SSHConnection } from '../ssh/connection';
import { parseAuthority } from '../ssh/destination';
import { Logger } from '../utils/logger';
import { RemoteLocationHistory } from '../history';

async function sshConnectForDir(hostInput: string, logger: Logger): Promise<SSHConnection> {
  const dest = parseAuthority('atom-remote+' + hostInput);
  const sshConfig = await resolveSSHConfig(dest);
  const ssh = new SSHConnection(logger);
  await ssh.connect(sshConfig);
  return ssh;
}

async function getHomeDir(ssh: SSHConnection): Promise<string> {
  const { stdout } = await ssh.exec('echo "$HOME"');
  return stdout.trim();
}

async function listDirs(ssh: SSHConnection, dir: string, showHidden = false): Promise<string[]> {
  try {
    const cmd = 'ls -d "' + dir + '"/*/ "' + dir + '"/.[!.]*/ "' + dir + '"/..?* 2>/dev/null | sort -u | head -50';
    const { stdout } = await ssh.exec(cmd, 10000);
    const all = stdout.trim().split('\n').filter(Boolean);
    if (!showHidden) {
      return all.filter(d => !d.startsWith(dir + '/.'));
    }
    return all;
  } catch {
    return [];
  }
}

let showHidden = false;

async function browseRemoteDir(
  ssh: SSHConnection,
  startDir: string,
  logger: Logger,
): Promise<string | null> {
  let currentDir = startDir;

  while (true) {
    const subdirs = await listDirs(ssh, currentDir, showHidden);
    logger.info('Dir: ' + currentDir + ' has ' + subdirs.length + ' subdirs');

    const items: (vscode.QuickPickItem & { action: string; dir: string })[] = [
      {
        label: '$(check) Select this folder',
        description: currentDir,
        action: 'select',
        dir: currentDir,
      },
      ...subdirs.map(d => ({
        label: '$(file-directory) ' + d,
        description: '',
        action: 'enter',
        dir: d,
      })),
      {
        label: '$(eye' + (showHidden ? '' : '-closed') + ') ' + (showHidden ? 'Hide' : 'Show') + ' hidden folders',
        description: '',
        action: 'toggleHidden',
        dir: '',
      },
      {
        label: '$(edit) Enter path manually...',
        description: '',
        action: 'manual',
        dir: '__manual__',
      },
    ];

    // If we can go up, add option
    if (currentDir !== '/') {
      items.unshift({
        label: '$(arrow-up) .. (parent)',
        description: '',
        action: 'parent',
        dir: currentDir,
      });
    }

    const picked = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select folder (current: ' + currentDir + ')',
      matchOnDescription: true,
    });

    if (!picked) {return null;}

    if (picked.action === 'select') {
      return currentDir;
    }

    if (picked.action === 'toggleHidden') {
      showHidden = !showHidden;
      continue;
    }

    if (picked.action === 'parent') {
      currentDir = currentDir.replace(/\/+$/, '');
      const idx = currentDir.lastIndexOf('/');
      currentDir = idx > 0 ? currentDir.slice(0, idx) : '/';
      continue;
    }

    if (picked.action === 'manual') {
      const input = await vscode.window.showInputBox({
        prompt: 'Enter path on remote',
        value: currentDir,
        placeHolder: '/home/user/path',
      });
      if (!input) {return null;}
      currentDir = input.replace(/\/+$/, '');
      // check if this path has subdirs
      const subs = await listDirs(ssh, currentDir);
      if (subs.length === 0 && currentDir !== '/') {
        // No subdirs, likely a file path - ask if they want to open it
        const confirm = await vscode.window.showQuickPick(
          [
            { label: '$(check) Open: ' + currentDir, dir: currentDir },
            { label: '$(sync) Browse subdirectories', dir: '__browse__' },
          ],
          { placeHolder: currentDir + ' has no subdirectories' },
        );
        if (!confirm) {return null;}
        if (confirm.dir !== '__browse__') {return confirm.dir;}
      }
      continue;
    }

    // Enter a subdirectory
    currentDir = picked.dir.replace(/\/+$/, '');
  }
}

export async function connectToHost(
  logger: Logger,
  history?: RemoteLocationHistory,
  preselectedHost?: string,
  onConnected?: () => void,
) {
  let selected: string;

  if (preselectedHost) {
    selected = preselectedHost;
  } else {
    const hosts = await listSSHHosts();
    if (hosts.length > 0) {
      const items = hosts.map(h => ({
        label: h,
        description: 'SSH host from ~/.ssh/config',
        host: h,
      } as vscode.QuickPickItem & { host: string }));
      const pick = await vscode.window.showQuickPick(items, {
        placeHolder: 'Select or type an SSH host',
        matchOnDescription: true,
      });
      if (pick) {
        selected = pick.host;
      } else {
        const manual = await vscode.window.showInputBox({
          prompt: 'Enter [user@]host[:port]',
          placeHolder: 'e.g., ubuntu@localhost:22222',
        });
        if (!manual) {return;}
        selected = manual;
      }
    } else {
      const manual = await vscode.window.showInputBox({
        prompt: 'Enter [user@]host[:port]',
        placeHolder: 'e.g., ubuntu@localhost:22222',
      });
      if (!manual) {return;}
      selected = manual;
    }
  }

  // Connect to remote and browse directories
  let ssh: SSHConnection | undefined;
  let remotePath: string | null = null;
  let remoteHome = '/home';

  try {
    await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification,
      title: 'Connecting to remote server...',
      cancellable: true,
    }, async (progress, token) => {
      token.onCancellationRequested(() => { throw new Error('Cancelled'); });
      progress.report({ message: 'Establishing SSH connection...' });
      ssh = await sshConnectForDir(selected, logger);
      progress.report({ message: 'Reading remote directories...' });
      remoteHome = await getHomeDir(ssh);
      logger.info('Remote home: ' + remoteHome);
    });

    if (!ssh) {return;}

    remotePath = await browseRemoteDir(ssh, remoteHome, logger);

    ssh.dispose();
  } catch (err) {
    logger.error('Failed to browse remote dirs: ' + err);
    const fallback = await vscode.window.showInputBox({
      prompt: 'Enter path to open on remote',
      value: '/home',
      placeHolder: '/home/user/path',
    });
    if (fallback) {remotePath = fallback;}
  }

  if (!remotePath) {return;}

  // Record path in history
  if (history) {
    await history.addLocation(selected, remotePath);
  }

  // Refresh tree in current window
  if (onConnected) {onConnected();}

  // Open remote folder
  const uri = vscode.Uri.from({
    scheme: 'vscode-remote',
    authority: 'atom-remote+' + selected,
    path: remotePath,
  });
  logger.info('Opening remote: ' + uri.toString());
  await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
}
