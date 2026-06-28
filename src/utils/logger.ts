import * as vscode from 'vscode';

export class Logger {
  private output: vscode.OutputChannel;

  constructor(name: string) {
    this.output = vscode.window.createOutputChannel(name);
  }

  debug(msg: string, ..._args: unknown[]) {
    this.output.appendLine(`[DEBUG] ${msg}`);
  }

  info(msg: string, ..._args: unknown[]) {
    this.output.appendLine(`[INFO] ${msg}`);
  }

  warn(msg: string, ..._args: unknown[]) {
    this.output.appendLine(`[WARN] ${msg}`);
  }

  error(msg: string, ..._args: unknown[]) {
    this.output.appendLine(`[ERROR] ${msg}`);
  }

  show() {
    this.output.show();
  }

  dispose() {
    this.output.dispose();
  }
}
