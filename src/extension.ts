import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { AtomRemoteResolver } from './resolver/authResolver';
import { connectToHost } from './commands/connect';
import { disconnect } from './commands/disconnect';
import { addNewHost } from './commands/addHost';
import { Logger } from './utils/logger';
import { HostTreeDataProvider, registerTreeCommands } from './views/hostTree';
import { RemoteLocationHistory } from './history';
import { watchSSHConfig } from './ssh/config';

const ATOM_REMOTE_AUTHORITY = 'atom-remote';
let logger: Logger;
let history: RemoteLocationHistory;

export function activate(context: vscode.ExtensionContext) {
  logger = new Logger('Atom Remote');
  logger.info('=== Atom Remote activating ===');

  history = new RemoteLocationHistory();

  // Register remote authority resolver
  const resolver = new AtomRemoteResolver(logger);
  context.subscriptions.push(
    vscode.workspace.registerRemoteAuthorityResolver(ATOM_REMOTE_AUTHORITY, resolver),
  );
  logger.info('Resolver registered');

  // Set up SSH hosts tree view
  const treeProvider = new HostTreeDataProvider(history, logger);
  context.subscriptions.push(
    vscode.window.registerTreeDataProvider('atomRemoteHosts', treeProvider),
  );
  logger.info('Tree view registered');

  // Watch SSH config for changes (polling fallback)
  const configWatcher = watchSSHConfig(() => {
    logger.info('SSH config changed, refreshing tree');
    treeProvider.refresh();
  });
  context.subscriptions.push({ dispose: () => configWatcher.close() });

  // Also refresh on file save (for when user edits config manually)
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((e) => {
      if (e.uri.fsPath.endsWith('/.ssh/config') || e.uri.fsPath.endsWith('/ssh_config')) {
        logger.info('SSH config saved, refreshing tree');
        treeProvider.refresh();
      }
    }),
  );

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand('atom-remote.connectToHost', () => connectToHost(logger, history, undefined, () => treeProvider.refresh())),
    vscode.commands.registerCommand('atom-remote.disconnect', () => disconnect(logger)),
    vscode.commands.registerCommand('atom-remote.addHost', async () => {
      await addNewHost(logger, (h) => connectToHost(logger, history, h, () => treeProvider.refresh()));
      treeProvider.refresh();
    }),
    vscode.commands.registerCommand('atom-remote.configureHosts', () => openSSHConfig()),
  );

  // Register tree-specific commands
  registerTreeCommands(context, treeProvider, history, logger);

  logger.info('Atom Remote activated');
}

async function openSSHConfig() {
  const configPath = path.join(os.homedir(), '.ssh', 'config');
  try {
    fs.accessSync(configPath);
  } catch {
    fs.writeFileSync(configPath, '');
  }
  const uri = vscode.Uri.file(configPath);
  await vscode.commands.executeCommand('vscode.open', uri);
}

export function deactivate() {
  if (logger) {logger.dispose();}
}
