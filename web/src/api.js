/** Thin fetch wrapper. Throws `Unauthorized` so the app can bounce back to the login screen. */
async function request(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });

  if (res.status === 401) {
    const err = new Error('Unauthorized');
    err.unauthorized = true;
    throw err;
  }
  if (!res.ok) {
    const payload = await res.json().catch(() => ({}));
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return res.status === 204 ? null : res.json();
}

export const api = {
  me: () => request('GET', '/me'),
  login: (password) => request('POST', '/login', { password }),
  logout: () => request('POST', '/logout'),

  about: () => request('GET', '/about'),

  tokens: () => request('GET', '/tokens'),
  createToken: (name) => request('POST', '/tokens', { name }),
  revokeToken: (id) => request('DELETE', `/tokens/${id}`),

  boards: () => request('GET', '/boards'),
  createBoard: (name) => request('POST', '/boards', { name }),
  updateBoard: (id, data) => request('PATCH', `/boards/${id}`, data),
  deleteBoard: (id) => request('DELETE', `/boards/${id}`),

  board: (boardId) => request('GET', boardId ? `/board?board_id=${boardId}` : '/board'),
  insights: (boardId) => request('GET', `/insights?board_id=${boardId}&tz=${new Date().getTimezoneOffset()}`),

  createCategory: (boardId, data) => request('POST', `/boards/${boardId}/categories`, data),
  updateCategory: (id, data) => request('PATCH', `/categories/${id}`, data),
  deleteCategory: (id) => request('DELETE', `/categories/${id}`),

  getProject: (id) => request('GET', `/projects/${id}`),
  createProject: (data) => request('POST', '/projects', data),
  updateProject: (id, data) => request('PATCH', `/projects/${id}`, data),
  moveProject: (id, data) => request('POST', `/projects/${id}/move`, data),
  deleteProject: (id) => request('DELETE', `/projects/${id}`),
  archivedProjects: () => request('GET', '/projects?archived=true'),

  addLink: (projectId, data) => request('POST', `/projects/${projectId}/links`, data),
  updateLink: (id, data) => request('PATCH', `/links/${id}`, data),
  deleteLink: (id) => request('DELETE', `/links/${id}`),

  addUpdate: (projectId, text) => request('POST', `/projects/${projectId}/updates`, { text }),
  deleteUpdate: (id) => request('DELETE', `/updates/${id}`),

  getCard: (id) => request('GET', `/cards/${id}`),
  cardHistory: (id) => request('GET', `/cards/${id}/history`),
  createCard: (data) => request('POST', '/cards', data),
  updateCard: (id, data) => request('PATCH', `/cards/${id}`, data),
  moveCard: (id, data) => request('POST', `/cards/${id}/move`, data),
  archiveCard: (id) => request('DELETE', `/cards/${id}`),
  archiveCards: (ids) => request('POST', '/cards/archive', { ids }),
  restoreCard: (id) => request('POST', `/cards/${id}/restore`),
  deleteCardForGood: (id) => request('DELETE', `/cards/${id}/permanent`),
  archivedCards: () => request('GET', '/cards?archived=true'),
  setLabel: (boardId, color, name) => request('PUT', `/boards/${boardId}/labels/${color}`, { name }),

  notes: (boardId) => request('GET', `/boards/${boardId}/notes`),
  addNote: (boardId, data) => request('POST', `/boards/${boardId}/notes`, data),
  updateNote: (id, data) => request('PATCH', `/notes/${id}`, data),
  deleteNote: (id) => request('DELETE', `/notes/${id}`),

  addCheck: (cardId, text) => request('POST', `/cards/${cardId}/checks`, { text }),
  updateCheck: (id, data) => request('PATCH', `/checks/${id}`, data),
  deleteCheck: (id) => request('DELETE', `/checks/${id}`),
};
