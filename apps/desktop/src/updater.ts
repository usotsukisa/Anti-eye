import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { app, shell } from 'electron';

export const GITHUB_REPO = 'usotsukisa/Anti-eye';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseNotes: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number;
  htmlUrl: string;
  publishedAt: string | null;
  error?: string;
}

export interface UpdateProgressEvent {
  status: 'downloading' | 'installing' | 'error';
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  message?: string;
}

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const na = pa[i] ?? 0;
    const nb = pb[i] ?? 0;
    if (na > nb) return 1;
    if (na < nb) return -1;
  }
  return 0;
}

interface GithubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GithubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  assets?: GithubAsset[];
}

export async function checkWindowsUpdate(): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion();
  const fallbackHtml = `https://github.com/${GITHUB_REPO}/releases`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    const res = await fetch(LATEST_RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': `FarLook-Desktop/${currentVersion}`,
      },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.status === 404) {
      return {
        currentVersion,
        latestVersion: currentVersion,
        hasUpdate: false,
        releaseNotes: '',
        downloadUrl: null,
        assetName: null,
        assetSize: 0,
        htmlUrl: fallbackHtml,
        publishedAt: null,
      };
    }

    if (!res.ok) {
      throw new Error(`GitHub API HTTP ${res.status}`);
    }

    const data = (await res.json()) as GithubReleaseResponse;
    const latestVersion = (data.tag_name || currentVersion).replace(/^v/i, '');
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const exeAsset =
      assets.find((a) => /FarLook-Setup-.*\.exe$/i.test(a.name)) ||
      assets.find((a) => /Setup-.*\.exe$/i.test(a.name)) ||
      assets.find((a) => /\.exe$/i.test(a.name));

    const hasUpdate = compareSemver(latestVersion, currentVersion) > 0 && Boolean(exeAsset);

    return {
      currentVersion,
      latestVersion,
      hasUpdate,
      releaseNotes: (data.body || '').trim(),
      downloadUrl: exeAsset?.browser_download_url ?? null,
      assetName: exeAsset?.name ?? null,
      assetSize: exeAsset?.size ?? 0,
      htmlUrl: data.html_url || fallbackHtml,
      publishedAt: data.published_at ?? null,
    };
  } catch (err) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      hasUpdate: false,
      releaseNotes: '',
      downloadUrl: null,
      assetName: null,
      assetSize: 0,
      htmlUrl: fallbackHtml,
      publishedAt: null,
      error: err instanceof Error ? err.message : '检查更新失败，请稍后重试',
    };
  }
}

export async function downloadAndInstallWindowsUpdate(
  downloadUrl: string,
  assetName: string,
  onProgress: (ev: UpdateProgressEvent) => void,
): Promise<{ ok: boolean; error?: string }> {
  if (!downloadUrl || !/^https:\/\//i.test(downloadUrl)) {
    return { ok: false, error: '无效的更新下载地址' };
  }

  const safeName = path.basename(assetName || 'FarLook-Setup-Update.exe').replace(/[^a-zA-Z0-9._-]/g, '_');
  const updateDir = path.join(app.getPath('temp'), 'farlook-updates');
  fs.mkdirSync(updateDir, { recursive: true });
  const targetPath = path.join(updateDir, safeName);
  const partPath = `${targetPath}.part`;

  try {
    onProgress({ status: 'downloading', percent: 0, downloadedBytes: 0, totalBytes: 0 });

    const res = await fetch(downloadUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': `FarLook-Desktop/${app.getVersion()}` },
    });

    if (!res.ok || !res.body) {
      throw new Error(`下载失败 (HTTP ${res.status})`);
    }

    const totalBytes = Number(res.headers.get('content-length') || 0);
    let downloadedBytes = 0;
    let lastEmitMs = 0;

    const fileStream = fs.createWriteStream(partPath);
    const reader = res.body.getReader();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          fileStream.write(Buffer.from(value));
          downloadedBytes += value.byteLength;
          const now = Date.now();
          if (now - lastEmitMs >= 180) {
            lastEmitMs = now;
            const percent =
              totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            onProgress({ status: 'downloading', percent, downloadedBytes, totalBytes });
          }
        }
      }
    } finally {
      await new Promise<void>((resolve, reject) => {
        fileStream.on('finish', resolve);
        fileStream.on('error', reject);
        fileStream.end();
      });
    }

    if (downloadedBytes < 1024 * 1024) {
      throw new Error('下载的安装包不完整，请重试或前往浏览器下载');
    }

    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
    fs.renameSync(partPath, targetPath);

    onProgress({
      status: 'installing',
      percent: 100,
      downloadedBytes,
      totalBytes: totalBytes || downloadedBytes,
      message: '正在启动一键静默更新，应用将自动重启…',
    });

    const child = spawn(targetPath, [], {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();

    setTimeout(() => {
      app.quit();
    }, 600);

    return { ok: true };
  } catch (err) {
    try {
      if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
    } catch {
      // ignore
    }
    const msg = err instanceof Error ? err.message : '下载更新失败';
    onProgress({ status: 'error', percent: 0, downloadedBytes: 0, totalBytes: 0, message: msg });
    return { ok: false, error: msg };
  }
}

export function openReleasePage(url: string): void {
  if (/^https:\/\//i.test(url)) {
    shell.openExternal(url).catch(() => {});
  }
}
