import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/Layout/ErrorBoundary';
import './styles/globals.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary page>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// other projects share the localhost origin
if (import.meta.env.PROD && !['localhost', '127.0.0.1'].includes(location.hostname)) {
  window.addEventListener('load', () => navigator.serviceWorker?.register('./sw.js'));
}
