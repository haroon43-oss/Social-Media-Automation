// Your video and thumbnail folders live on disk (no upload limits, nothing leaves your PC until it is posted).
const fs = require('fs');
const path = require('path');
const { env } = require('./config');

const dirs = () => ({
  videos: path.resolve(env('VIDEO_DIR', './media/videos')),
  thumbs: path.resolve(env('THUMBNAIL_DIR', './media/thumbnails')),
});
const EXT = { videos: /\.(mp4|mov|m4v|webm)$/i, thumbs: /\.(jpe?g|png)$/i };
const baseOf = (n) => n.replace(/\.[^.]+$/, '').toLowerCase();
const safeName = (n) => path.basename(String(n)).replace(/[^\w.\- ]/g, '_');
const allowed = (kind, name) => (kind === 'videos' ? /\.(mp4|mov|m4v|webm|json)$/i : kind === 'thumbs' ? EXT.thumbs : /$^/).test(name);
const destPath = (kind, name) => path.join(dirs()[kind], safeName(name));

// A video can have a description file with the same name: trip.mp4 + trip.json
//   { "topic": "...", "description": "...", "keywords": ["..."] }
async function listLibrary() {
  const d = dirs();
  await Promise.all(Object.values(d).map((p) => fs.promises.mkdir(p, { recursive: true })));
  const [vf, tf] = await Promise.all([fs.promises.readdir(d.videos), fs.promises.readdir(d.thumbs)]);
  const videos = [];
  for (const name of vf.filter((n) => EXT.videos.test(n)).sort().slice(0, 200)) {
    const base = baseOf(name);
    const side = vf.find((n) => /\.json$/i.test(n) && baseOf(n) === base);
    let info = null;
    if (side) { try { info = JSON.parse(await fs.promises.readFile(path.join(d.videos, side), 'utf8')); } catch { /* ignore a broken description file */ } }
    const full = path.join(d.videos, name);
    videos.push({ name, base, path: full, size: (await fs.promises.stat(full)).size, info });
  }
  const thumbs = tf.filter((n) => EXT.thumbs.test(n)).sort().map((name) => ({ name, base: baseOf(name), path: path.join(d.thumbs, name) }));
  return { videos, thumbs };
}

// Files from the picked name only, so a crafted name can never point outside the folders.
async function resolve(kind, name) {
  const full = path.join(dirs()[kind], path.basename(name));
  const st = await fs.promises.stat(full).catch(() => null);
  if (!st) throw new Error(`${name} is no longer in your ${kind === 'videos' ? 'video' : 'thumbnail'} folder.`);
  return { name: path.basename(name), path: full, size: st.size };
}

module.exports = { dirs, listLibrary, resolve, safeName, allowed, destPath };
