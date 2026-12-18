export class UnauthorizedError extends Error {
  constructor() {
    super('Your passcode was rejected. Please unlock the app again.');
    this.name = 'UnauthorizedError';
  }
}

export async function apiRequest(path, { passcode, method = 'GET', body, signal } = {}) {
  const headers = { 'X-App-Passcode': passcode };
  const options = { method, headers, signal };
  if (body !== undefined) {
    if (body instanceof FormData) {
      options.body = body;
    } else {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
  }

  let response;
  try {
    response = await fetch(path, options);
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new Error('Could not reach the API. Check that the backend is running.');
  }

  if (response.status === 401) throw new UnauthorizedError();
  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    try {
      const payload = await response.json();
      if (payload.detail) message = payload.detail;
    } catch {
      // Keep the status message when the server response is not JSON.
    }
    throw new Error(message);
  }

  if (response.status === 204) return null;
  return response.json();
}
