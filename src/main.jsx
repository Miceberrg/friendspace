import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { AuthProvider } from './lib/auth';
import { isConfigured } from './lib/supabase';
import './styles.css';

function NotConfigured() {
  return (
    <div className="auth-page">
      <div className="card">
        <h1>Almost there</h1>
        <p className="muted">
          The app can't find your Supabase settings. Copy <code>.env.example</code> to <code>.env</code>, fill in
          the two values, then restart <code>npm run dev</code>. See SETUP.md, step 4.
        </p>
      </div>
    </div>
  );
}

// Service worker: needed for push notifications (and, in Phase 7, installing + offline).
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    {isConfigured ? (
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    ) : (
      <NotConfigured />
    )}
  </StrictMode>,
);
