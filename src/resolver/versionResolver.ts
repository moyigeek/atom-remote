import { Logger } from '../utils/logger';

export class VersionResolver {
  private logger: Logger;
  private static cachedTag: string | null = null;

  constructor(logger: Logger) {
    this.logger = logger;
  }

  async getLatestTag(): Promise<string> {
    if (VersionResolver.cachedTag) {
      return VersionResolver.cachedTag;
    }

    try {
      const response = await fetch('https://api.github.com/repos/VSCodium/vscodium/releases/latest', {
        headers: { 'Accept': 'application/vnd.github.v3+json', 'User-Agent': 'atom-remote' },
      });

      if (!response.ok) {
        throw new Error('GitHub API responded with ' + response.status);
      }

      const data = await response.json() as { tag_name: string };
      const tag = data.tag_name;
      VersionResolver.cachedTag = tag;
      this.logger.info('Latest VSCodium release tag: ' + tag);
      return tag;
    } catch (err) {
      this.logger.error('Failed to fetch latest release tag: ' + err);

      const fallbackTag = '1.121.03429';
      this.logger.warn('Using fallback tag: ' + fallbackTag);
      return fallbackTag;
    }
  }

  static clearCache() {
    VersionResolver.cachedTag = null;
  }
}
