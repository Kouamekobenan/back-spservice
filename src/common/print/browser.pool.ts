import puppeteer, { Browser } from 'puppeteer';
import { existsSync } from 'fs';

let browserInstance: Browser | null = null;

function resolveExecutablePath(): string | undefined {
  const configured = process.env.PUPPETEER_EXECUTABLE_PATH?.trim();
  if (configured && existsSync(configured)) {
    return configured;
  }

  // Fallback automatique sous Windows (Chrome / Edge déjà installés) et Linux
  const candidates =
    process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }

  // Laisse Puppeteer utiliser son Chromium embarqué si présent
  return undefined;
}

export async function getBrowser(): Promise<Browser> {
  if (!browserInstance || !browserInstance.connected) {
    browserInstance = await puppeteer.launch({
      headless: true,
      executablePath: resolveExecutablePath(),
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
  }
  return browserInstance;
}
