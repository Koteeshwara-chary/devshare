import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { CopyRow } from './common';

/**
 * The first-visit page: served by a gateway with no console attached. That is
 * every new visitor, so it is a starting point, not an error.
 */
export default function Welcome() {
  const { t } = useTranslation();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const origin = window.location.origin;
  const flag = /^https?:\/\/(localhost|127\.0\.0\.1):8080$/.test(origin)
    ? ''
    : ` --gateway ${origin}`;
  const command = `npx @koteeshwara-chary/devshare${flag}`;
  const cloneCommand = `npm run console${flag ? ` --${flag}` : ''}`;

  const open = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const response = await fetch(
        `/__devshare/api/resolve?key=${encodeURIComponent(key.trim())}`
      );
      let data = {};
      try { data = await response.json(); } catch { /* not json */ }

      if (!response.ok) throw new Error(data.error || t('welcome.keyUnknown'));
      if (data.status !== 'online') throw new Error(t('welcome.keyOffline'));
      window.location.href = data.url;
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="wrap grid">
      <section className="card">
        <div className="card-head">
          <span className="role-badge role-receive">{t('badge.receive')}</span>
          <h2>{t('welcome.receiveTitle')}</h2>
        </div>
        <form onSubmit={open} autoComplete="off">
          <label htmlFor="welcome-key">{t('welcome.keyLabel')}</label>
          <input
            id="welcome-key"
            required
            spellCheck="false"
            placeholder={t('welcome.keyPlaceholder')}
            value={key}
            onChange={(event) => setKey(event.target.value)}
          />
          <button className="primary" type="submit" disabled={busy}>{t('welcome.open')}</button>
        </form>
        <p className="hint">{t('welcome.linkHint')}</p>
        {error && <div className="alert error">{error}</div>}
      </section>

      <section className="card">
        <div className="card-head">
          <span className="role-badge role-share">{t('badge.share')}</span>
          <h2>{t('welcome.shareTitle')}</h2>
        </div>
        <p className="hint">
          <Trans i18nKey="welcome.shareIntro" components={{ code: <code className="inline" /> }} />
        </p>
        <CopyRow text={command} />
        <p className="hint">
          <Trans i18nKey="welcome.shareOutro" components={{ strong: <strong /> }} />
        </p>
        <details className="advanced">
          <summary>{t('welcome.clone')}</summary>
          <CopyRow text={cloneCommand} />
        </details>
      </section>
    </main>
  );
}
