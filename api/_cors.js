// Lets the Cloude web app (on its own website) call these alerts endpoints.
// Allowed: cloude.solutions, anything on netlify.app, and localhost for testing.
// To allow another website, add it to the ALLOWED_ORIGINS setting in Vercel (comma separated, e.g. https://my-app.com).
const OK = /^https:\/\/([a-z0-9-]+\.)*(cloude\.solutions|netlify\.app)$/i;
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

module.exports = function cors(req, res) {
  const origin = req.headers.origin;
  const extra = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (origin && (OK.test(origin) || LOCAL.test(origin) || extra.indexOf(origin) >= 0)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '86400');
  }
  if (req.method === 'OPTIONS') { res.status(204).end(); return true; }   // the browser's permission check
  return false;
};
