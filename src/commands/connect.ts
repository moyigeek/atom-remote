import * as vscode from 'vscode';
import * as os from 'os';
import { listSSHHosts } from '../ssh/config';
import { Logger } from '../utils/logger';
import { RemoteLocationHistory } from '../history';

export async function connectToHost(logger: Logger, history?: RemoteLocationHistory, preselectedHost?: string, onConnected?: () => void) {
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

  // Ask for remote path to open
  const defaultPath = '/home/' + os.userInfo().username;
  const remotePath = await vscode.window.showInputBox({
    prompt: 'Enter path to open on the remote',
    value: defaultPath,
    placeHolder: '/home/user (default)',
  });
  if (!remotePath) {return;}

  const authority = 'atom-remote+' + selected;
  const uri = vscode.Uri.from({
    scheme: 'vscode-remote',
    authority,
    path: remotePath,
  });

  logger.info('Opening remote: ' + uri.toString());

  // Record path in history
  if (history) {
    await history.addLocation(selected, remotePath);
  }

  // Refresh tree in current window before opening new window
  if (onConnected) {
    onConnected();
  }

  await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
}
