import * as vscode from 'vscode';
import * as path from 'path';
import { listSSHHosts } from '../ssh/config';
import { RemoteLocationHistory } from '../history';
import { Logger } from '../utils/logger';
import { connectToHost } from '../commands/connect';

class HostTreeItem {
  constructor(
    public hostname: string,
    public locations: string[],
  ) {}
}

class HostLocationTreeItem {
  constructor(
    public location: string,
    public hostname: string,
  ) {}
}

type Item = HostTreeItem | HostLocationTreeItem;
type Arg = string | Item;

function getHostname(arg: Arg): string {
  return typeof arg === 'string' ? arg : arg.hostname;
}

function getLocation(arg: Arg): string | undefined {
  return arg instanceof HostLocationTreeItem ? arg.location : undefined;
}

export class HostTreeDataProvider implements vscode.TreeDataProvider<Item> {
  private _onDidChangeTreeData = new vscode.EventEmitter<Item | undefined>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  constructor(
    private history: RemoteLocationHistory,
    private logger: Logger,
  ) {}

  refresh(): void {
    this._onDidChangeTreeData.fire(undefined);
  }

  getTreeItem(element: Item): vscode.TreeItem {
    if (element instanceof HostLocationTreeItem) {
      const label = path.posix.basename(element.location).replace(/\.code-workspace$/, ' (Workspace)');
      const item = new vscode.TreeItem(label);
      item.description = path.posix.dirname(element.location);
      item.iconPath = new vscode.ThemeIcon('folder');
      item.contextValue = 'sshHostLocation';
      item.command = {
        command: 'atom-remote.reopenLocation',
        title: 'Reopen',
        arguments: [element.hostname, element.location],
      };
      return item;
    }

    const item = new vscode.TreeItem(element.hostname);
    item.collapsibleState = element.locations.length
      ? vscode.TreeItemCollapsibleState.Collapsed
      : vscode.TreeItemCollapsibleState.None;
    item.iconPath = new vscode.ThemeIcon('vm');
    item.contextValue = 'sshHost';
    item.description = 'SSH host';
    item.tooltip = 'Connect to ' + element.hostname;
    item.command = {
      command: 'atom-remote.connectFromTree',
      title: 'Connect',
      arguments: [element.hostname],
    };
    return item;
  }

  async getChildren(element?: Item): Promise<Item[]> {
    if (!element) {
      const hosts = await listSSHHosts();
      return hosts.map(h => new HostTreeItem(h, this.history.getHistory(h)));
    }
    if (element instanceof HostTreeItem) {
      return element.locations.map(loc => new HostLocationTreeItem(loc, element.hostname));
    }
    return [];
  }
}

export function registerTreeCommands(context: vscode.ExtensionContext, provider: HostTreeDataProvider, history: RemoteLocationHistory, logger: Logger) {
  context.subscriptions.push(

    vscode.commands.registerCommand('atom-remote.connectFromTree', async (arg: Arg) => {
      const hostname = getHostname(arg);
      logger.info('Connect from tree: ' + hostname);
      await connectToHost(logger, history, hostname, () => provider.refresh());
    }),

    vscode.commands.registerCommand('atom-remote.reopenLocation', async (arg: Arg, location?: string) => {
      const hostname = getHostname(arg);
      const loc = location || getLocation(arg) || '/';
      logger.info('Reopen: ' + hostname + loc);
      const uri = vscode.Uri.from({
        scheme: 'vscode-remote',
        authority: 'atom-remote+' + hostname,
        path: loc,
      });
      await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true });
    }),

    vscode.commands.registerCommand('atom-remote.connectInCurrentWindow', async (arg: Arg) => {
      const hostname = getHostname(arg);
      logger.info('Connect in current: ' + hostname);
      const uri = vscode.Uri.from({
        scheme: 'vscode-remote',
        authority: 'atom-remote+' + hostname,
      });
      await vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: false });
    }),

    vscode.commands.registerCommand('atom-remote.refreshHosts', () => provider.refresh()),

    vscode.commands.registerCommand('atom-remote.deleteHistoryItem', async (item: HostLocationTreeItem) => {
      await history.removeLocation(item.hostname, item.location);
      provider.refresh();
    }),

    vscode.commands.registerCommand('atom-remote.clearHostHistory', async (item: HostTreeItem) => {
      await history.clearHost(item.hostname);
      provider.refresh();
    }),
  );
}
