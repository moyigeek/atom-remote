export interface PlatformInfo {
  os: string;
  arch: string;
  rehArch: string;
}

const ARCH_MAP: Record<string, string> = {
  'x86_64': 'x64',
  'amd64': 'x64',
  'aarch64': 'arm64',
  'arm64': 'arm64',
  'armv7l': 'armhf',
  'armv6l': 'armhf',
  'riscv64': 'riscv64',
  'loongarch64': 'loong64',
};

const OS_MAP: Record<string, string> = {
  'Linux': 'linux',
  'Darwin': 'darwin',
  'Windows_NT': 'win32',
};

export function mapPlatform(os: string, arch: string): PlatformInfo {
  const mappedOS = OS_MAP[os] || os.toLowerCase();
  const mappedArch = ARCH_MAP[arch];
  if (!mappedArch) {
    throw new Error(`Unsupported architecture: ${arch}`);
  }
  if (mappedOS !== 'linux') {
    throw new Error(`Unsupported OS: ${os} (only Linux is supported for remote server)`);
  }
  return {
    os: mappedOS,
    arch: arch,
    rehArch: mappedArch,
  };
}

export function getServerArchiveName(version: string, release: string, platform: PlatformInfo): string {
  return `vscodium-reh-linux-${platform.rehArch}-${version}.${release}.tar.gz`;
}
