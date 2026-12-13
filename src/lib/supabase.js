import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isConfigured = Boolean(url && key && !url.includes('YOUR-PROJECT-ID'));

// The anon/publishable key is safe in the browser: Row Level Security protects the data.
export const supabase = isConfigured ? createClient(url, key) : null;

// Must match EMAIL_DOMAIN in supabase/functions/signup/index.ts.
// Logins are username-only; Supabase needs an email, so we build a fake one. No mail is sent.
export const EMAIL_DOMAIN = 'friendspace.local';
export const usernameToEmail = (username) => `${username.trim().toLowerCase()}@${EMAIL_DOMAIN}`;

export const USERNAME_RE = /^[a-z0-9_.]{3,20}$/;

// Call an Edge Function and turn its error JSON into a readable message.
export async function callFunction(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let message = error.message;
    try {
      const json = await error.context.json();
      if (json?.error) message = json.error;
    } catch {
      /* not JSON */
    }
    throw new Error(message);
  }
  return data;
}
