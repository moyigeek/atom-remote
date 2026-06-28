import * as vscode from 'vscode';
import { Logger } from '../utils/logger';

export async function disconnect(logger: Logger) {
  const isRemote = vscode.env.remoteName;
  if (!isRemote) {
    vscode.window.showInformationMessage('Not currently connected to a remote host.');
    return;
  }

  logger.info(`Disconnecting from remote: ${vscode.env.remoteAuthority}`);

  const confirm = await vscode.window.showInformationMessage(
    `Disconnect from "${vscode.env.remoteAuthority}"?`,
    { modal: true },
    'Disconnect'
  );

  if (confirm === 'Disconnect') {
    await vscode.commands.executeCommand('vscode.newWindow', { forceNewWindow: true });
  }
}
