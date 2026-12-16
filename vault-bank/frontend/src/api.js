import { startLoading, stopLoading } from './loader';

// Every call to the backend goes through here.
// While a call runs, the spinner screen shows (pass `quiet: true` for small background calls).
const API = (import.meta.env.VITE_API_URL || 'https://nuvpay-finance.onrender.com').replace(/\/+$/, '');

let onUnauthorized = () => {};
export const setUnauthorizedHandler = (fn) => {
  onUnauthorized = fn;
};

// `token` can be passed to use a login that is not saved yet (right after sign-up).
export async function api(path, { method = 'GET', body, token: given, quiet = false } = {}) {
  if (quiet) return request(path, { method, body, token: given });
  startLoading();
  try {
    return await request(path, { method, body, token: given });
  } finally {
    stopLoading();
  }
}

async function request(path, { method, body, token: given }) {
  const token = given || localStorage.getItem('token');

  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('Cannot reach the server. Is the backend running?');
  }

  let data = {};
  try {
    data = await res.json();
  } catch {
    /* empty response */
  }

  if (!res.ok) {
    if (res.status === 401 && token && !given) onUnauthorized(); // session expired: send them to log in
    throw new Error(data.error || 'Something went wrong');
  }
  return data;
}
