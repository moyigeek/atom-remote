declare module 'vscode' {
  export interface RemoteAuthorityResolverContext {
    readonly resolveAttempt: number;
    readonly execServer?: unknown;
  }

  export class ResolvedAuthority {
    readonly host: string;
    readonly port: number;
    readonly connectionToken?: string;
    constructor(host: string, port: number, connectionToken?: string);
  }

  export interface ResolvedOptions {
    extensionHostEnv?: { [key: string]: string | null };
  }

  export interface TunnelInformation {
    environmentTunnels?: { remoteAddress: { port: number; host: string }; localAddress: { port: number; host: string } | string }[];
  }

  export type ResolverResult = ResolvedAuthority & ResolvedOptions & TunnelInformation;

  export interface RemoteAuthorityResolver {
    resolve(authority: string, context: RemoteAuthorityResolverContext): ResolverResult | Thenable<ResolverResult>;
    tunnelFactory?: (tunnelOptions: { remoteAddress: { port: number; host: string }; localAddressPort?: number; label?: string; privileges?: unknown[] }, tunnelCreationOptions: { elevationRequired?: boolean }) => Thenable<{ remoteAddress: { port: number; host: string }; localAddress: { port: number; host: string } | string; onDidDispose: { (listener: () => void): unknown }; dispose(): void }>;
  }

  export namespace workspace {
    export function registerRemoteAuthorityResolver(authorityPrefix: string, resolver: RemoteAuthorityResolver): Disposable;
  }

  export namespace env {
    export const remoteAuthority: string | undefined;
  }
}
