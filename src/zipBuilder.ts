import JSZip from 'jszip';
import { ExtensionConfig, generateExtensionFiles } from './extensionGenerator';

export async function buildExtensionZip(config: ExtensionConfig): Promise<Blob> {
  const zip = new JSZip();
  const files = generateExtensionFiles(config);

  for (const file of files) {
    zip.file(file.path, file.content);
  }

  // Bundle local lame.min.js (required by MV3 CSP)
  const lameRes = await fetch('/lame.min.js');
  if (!lameRes.ok) {
    throw new Error('无法读取本地 lame.min.js 编码库');
  }
  const lameText = await lameRes.text();
  zip.file('lame.min.js', lameText);

  // Bundle extension PNG icons
  for (const size of [16, 48, 128]) {
    const iconRes = await fetch(`/extension-icons/icon${size}.png`);
    if (iconRes.ok) {
      const buf = await iconRes.arrayBuffer();
      zip.file(`icons/icon${size}.png`, buf);
    }
  }

  return zip.generateAsync({ type: 'blob' });
}
