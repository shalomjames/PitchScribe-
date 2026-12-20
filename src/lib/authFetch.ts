import { supabase, isLocalTestMode } from './supabase';
import { apiUrl, API_URL } from '../config';

export { API_URL, apiUrl };

export async function authFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const { data: { session } } = await supabase.auth.getSession();

  const headers = new Headers(init?.headers);
  if (session?.access_token) {
    headers.set('Authorization', `Bearer ${session.access_token}`);
  } else if (!isLocalTestMode) {
    // Local preview mode: backend accepts unauthenticated local-test requests
    // (server-side LOCAL_TEST_MODE, dev only). Production always requires a token.
    throw new Error('Please log in again.');
  }

  const resolvedInput = typeof input === 'string' ? apiUrl(input) : input;

  const response = await fetch(resolvedInput, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    throw new Error('Your session expired. Please log in again.');
  }

  return response;
}
