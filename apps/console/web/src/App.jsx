import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Typography from '@mui/material/Typography';
import { api, TOKEN } from './api';
import Footer from './components/Footer';
import { CardGrid, Hint, Masthead, Wrap } from './components/ui';
import Welcome from './components/Welcome';
import ShareCard from './components/ShareCard';
import ReceiveCard from './components/ReceiveCard';
import HostsCard from './components/HostsCard';

const POLL_MS = 1500;

/**
 * Misses tolerated before giving the screen back. One failed poll is a blip;
 * several mean the console is gone - Ctrl+C, an expired session, or a gateway
 * redeploy that wiped it - and its buttons could only fail.
 */
export const POLL_MISSES_ALLOWED = 3;

/**
 * One `screen` value decides what is shown, so two screens can never be on
 * the page at once:
 *   loading  - first check in flight
 *   welcome  - served by a gateway with no console attached
 *   auth     - a console exists but this browser is not authorised, or the
 *              connection to it was lost
 *   app      - the live console
 */
export default function App({ gateway }) {
  const { t } = useTranslation();
  const [screen, setScreen] = useState({ name: 'loading' });
  const [data, setData] = useState(null);
  const [ports, setPorts] = useState([]);

  const refresh = useCallback(async () => {
    const next = await api('/api/state');
    setData(next);
    return next;
  }, []);

  useEffect(() => { document.title = t('app.title'); }, [t]);

  // First load: is there a console behind this page, and may we use it?
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await refresh();
      } catch (error) {
        if (cancelled) return;
        // On a gateway with no console attached this is a first visit, not
        // an authorisation failure.
        if (gateway) { setScreen({ name: 'welcome' }); return; }
        setScreen(TOKEN
          ? { name: 'auth', message: error.message }
          : { name: 'auth', messageKey: 'auth.notAuthorised' });
        return;
      }
      if (cancelled) return;
      setScreen({ name: 'app' });
      window.history.replaceState({}, '', window.location.pathname);
      api('/api/scan').then((result) => setPorts(result.ports || [])).catch(() => {});
    })();
    return () => { cancelled = true; };
  }, [refresh, gateway]);

  // While the console is shown, keep it current - and let go if it vanishes.
  useEffect(() => {
    if (screen.name !== 'app') return undefined;
    let misses = 0;
    const id = setInterval(async () => {
      try {
        await refresh();
        misses = 0;
      } catch {
        misses += 1;
        if (misses < POLL_MISSES_ALLOWED) return;
        clearInterval(id);
        setScreen(gateway ? { name: 'welcome' } : { name: 'auth', messageKey: 'auth.lost' });
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [screen.name, refresh, gateway]);

  return (
    <>
      <Masthead>
        <Wrap>
          <Typography variant="h1">{t('app.title')}</Typography>
          <Typography color="text.secondary" sx={{ mt: '0.35rem' }}>{t('app.tagline')}</Typography>
        </Wrap>
      </Masthead>

      {screen.name === 'loading' && <Wrap><Hint>{t('app.loading')}</Hint></Wrap>}

      {screen.name === 'auth' && (
        <Wrap>
          <Alert severity="error">{screen.message ?? t(screen.messageKey)}</Alert>
        </Wrap>
      )}

      {screen.name === 'welcome' && <Welcome />}

      {screen.name === 'app' && data && (
        <CardGrid>
          <ShareCard data={data} ports={ports} refresh={refresh} />
          <ReceiveCard data={data} refresh={refresh} />
          <HostsCard data={data} refresh={refresh} />
        </CardGrid>
      )}

      <Footer />
    </>
  );
}
