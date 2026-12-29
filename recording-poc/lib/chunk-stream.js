import fs from 'node:fs';

/** @type {{ webmPath: string; writeStream: import('fs').WriteStream; streamedBytes: number; chunkCount: number } | null} */
let activeSink = null;

/**
 * Wire page → Node incremental WebM chunk writes (one active sink per page at a time).
 * @param {import('playwright').Page} page
 * @param {string} webmPath
 */
export async function attachChunkWriter(page, webmPath) {
  const exposeName = '__gamePilotWriteChunk';
  try {
    await page.exposeFunction(exposeName, (b64) => {
      if (!activeSink?.writeStream) return;
      const buf = Buffer.from(b64, 'base64');
      activeSink.writeStream.write(buf);
      activeSink.streamedBytes += buf.length;
      activeSink.chunkCount += 1;
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!msg.includes('has been already registered')) throw e;
  }

  if (activeSink?.writeStream) {
    try { activeSink.writeStream.end(); } catch { /* ignore */ }
  }
  activeSink = {
    webmPath,
    writeStream: fs.createWriteStream(webmPath),
    streamedBytes: 0,
    chunkCount: 0,
  };

  return {
    webmPath,
    get streamedBytes() {
      return activeSink?.webmPath === webmPath ? activeSink.streamedBytes : 0;
    },
    get chunkCount() {
      return activeSink?.webmPath === webmPath ? activeSink.chunkCount : 0;
    },
    async closeWriter() {
      if (!activeSink || activeSink.webmPath !== webmPath) return;
      const sink = activeSink;
      await new Promise((resolve, reject) => {
        sink.writeStream.end((err) => (err ? reject(err) : resolve()));
      });
      if (activeSink === sink) activeSink = null;
    },
    async removeEmptyWebm() {
      await this.closeWriter();
      if (fs.existsSync(webmPath) && fs.statSync(webmPath).size < 256) {
        fs.unlinkSync(webmPath);
      }
    },
  };
}