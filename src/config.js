const env = (k, d = '') => process.env[k] || d;

// provider = which login the platform uses (Facebook and Instagram share "meta")
const PLATFORMS = {
  youtube: { label: 'YouTube', provider: 'google' },
  facebook: { label: 'Facebook', provider: 'meta' },
  instagram: { label: 'Instagram', provider: 'meta' },
};

const PORT = () => Number(env('PORT', '3000'));
const APP_URL = () => env('APP_URL', `http://localhost:${PORT()}`).replace(/\/$/, '');
const ver = () => env('META_GRAPH_VERSION', 'v25.0');
const graph = () => `https://graph.facebook.com/${ver()}`;
const graphVideo = () => `https://graph-video.facebook.com/${ver()}`;

module.exports = { env, PLATFORMS, PORT, APP_URL, ver, graph, graphVideo };
