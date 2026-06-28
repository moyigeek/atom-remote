export interface SshDestination {
  host: string;
  user?: string;
  port?: number;
  raw: string;
}

export function parseAuthority(authority: string): SshDestination {
  let raw = authority;

  const prefixes = ['atom-remote+', 'atom-remote%2B'];
  let matched = false;
  for (const prefix of prefixes) {
    if (raw.startsWith(prefix)) {
      raw = raw.slice(prefix.length);
      matched = true;
      break;
    }
  }

  if (!matched) {
    raw = authority;
  }

  raw = raw.replace(/%40/g, '@');

  let user: string | undefined;
  let host: string;
  let port: number | undefined;

  const atIdx = raw.lastIndexOf('@');
  if (atIdx >= 0) {
    user = raw.slice(0, atIdx);
    host = raw.slice(atIdx + 1);
  } else {
    host = raw;
  }

  const colonIdx = host.lastIndexOf(':');
  if (colonIdx >= 0) {
    const portStr = host.slice(colonIdx + 1);
    if (/^\d+$/.test(portStr)) {
      port = parseInt(portStr, 10);
      host = host.slice(0, colonIdx);
    }
  }

  return { host, user, port, raw: authority };
}
