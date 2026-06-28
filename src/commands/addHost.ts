import * as vscode from 'vscode';
import { addHostToConfig } from '../ssh/config';
import { Logger } from '../utils/logger';

export async function addNewHost(logger: Logger, onConnect?: (host: string) => Promise<void>) {
  const host = await vscode.window.showInputBox({
    prompt: 'Enter a name for this SSH host',
    placeHolder: 'e.g., my-server',
    validateInput: (val: string) => val.trim() ? null : 'Host name is required',
  });
  if (!host) {return;}

  const hostName = await vscode.window.showInputBox({
    prompt: 'Enter hostname or IP address',
    placeHolder: 'e.g., example.com or 192.168.1.100',
    value: host,
    validateInput: (val: string) => val.trim() ? null : 'Hostname is required',
  });
  if (!hostName) {return;}

  const user = await vscode.window.showInputBox({
    prompt: 'Enter SSH user (optional)',
    placeHolder: 'e.g., ubuntu, root',
  });

  const portStr = await vscode.window.showInputBox({
    prompt: 'Enter SSH port (optional, default 22)',
    placeHolder: '22',
    validateInput: (val: string) => {
      if (!val) {return null;}
      return /^\d+$/.test(val) ? null : 'Port must be a number';
    },
  });

  const port = portStr ? parseInt(portStr, 10) : undefined;

  try {
    await addHostToConfig(host, hostName, user || '', port);
    logger.info('Added SSH host: ' + host);
    vscode.window.showInformationMessage('Host "' + host + '" added to SSH config.');

    const connect = await vscode.window.showInformationMessage(
      'Connect to "' + host + '" now?',
      'Connect',
    );
    if (connect && onConnect) {
      await onConnect(host);
    }
  } catch (err) {
    logger.error('Failed to add host: ' + err);
    vscode.window.showErrorMessage('Failed to add SSH host: ' + err);
  }
}
