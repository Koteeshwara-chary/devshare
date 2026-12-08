import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './app.css';
import { initI18n, DEFAULT_REMOTE } from './i18n';
import { gatewayInfo } from './api';
import App from './App';

(async () => {
  // A gateway can point the text at a different host via DEVSHARE_LOCALES_URL
  // without a rebuild. A console on this machine uses the default.
  const gateway = await gatewayInfo();
  await initI18n((gateway && gateway.localesUrl) || DEFAULT_REMOTE);

  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <App gateway={gateway} />
    </StrictMode>
  );
})();
