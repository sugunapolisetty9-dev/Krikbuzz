const API_BASE = import.meta.env.VITE_API_BASE || '';

async function request(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = data.code;
    err.retryAfterMs = data.retryAfterMs;
    throw err;
  }
  return data;
}

export const api = {
  health: () => request('/api/health'),
  signup: (payload) => request('/api/auth/signup', { method: 'POST', body: payload }),
  login: (payload) => request('/api/auth/login', { method: 'POST', body: payload }),
  me: (token) => request('/api/auth/me', { token }),
  getMatches: () => request('/api/matches'),
  getMatch: (id) => request(`/api/matches/${encodeURIComponent(id)}`),
  getBalls: (id, since = 0, cycle = 'current') =>
    request(`/api/matches/${encodeURIComponent(id)}/balls?since=${since}&cycle=${cycle}`),
  placePrediction: (id, payload, token) =>
    request(`/api/matches/${encodeURIComponent(id)}/predictions`, {
      method: 'POST',
      body: payload,
      token,
    }),
  getMyPredictions: (id, token) =>
    request(`/api/matches/${encodeURIComponent(id)}/predictions/me`, { token }),
  getLeaderboard: (id) => request(`/api/matches/${encodeURIComponent(id)}/leaderboard`),
  getChat: (id) => request(`/api/matches/${encodeURIComponent(id)}/chat`),
  sendChat: (id, text, token) =>
    request(`/api/matches/${encodeURIComponent(id)}/chat`, {
      method: 'POST',
      body: { text },
      token,
    }),
  askMatch: (id, question, token) =>
    request(`/api/matches/${encodeURIComponent(id)}/ask`, {
      method: 'POST',
      body: { question },
      token,
    }),
  simulate: (id, payload, token) =>
    request(`/api/matches/${encodeURIComponent(id)}/simulate`, {
      method: 'POST',
      body: payload,
      token,
    }),
};

export function buildWsUrl(matchId, sinceSeq) {
  const explicit = import.meta.env.VITE_WS_BASE;
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = explicit || `${proto}//${window.location.host}`;
  const params = new URLSearchParams({ matchId });
  if (typeof sinceSeq === 'number' && sinceSeq >= 0) {
    params.set('since', String(sinceSeq));
  }
  return `${base}/ws?${params.toString()}`;
}
