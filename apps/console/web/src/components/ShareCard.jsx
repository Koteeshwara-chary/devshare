import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { api } from '../api';
import { CopyRow, LogBox, MetaRow, StopButton, useUptime } from './common';

function ShareEntry({ share, onStop }) {
  const { t } = useTranslation();
  const uptime = useUptime();

  return (
    <div className="entry">
      <div className="entry-head">
        <span className={`dot ${share.status}`} />
        <span className="entry-title">{share.localUrl}</span>
        <StopButton onStop={() => onStop(share.id)} />
      </div>

      <p className="hint">{t(`share.status.${share.status}`, { defaultValue: share.status })}</p>
      {share.error && <div className="alert error">{share.error}</div>}

      <h3>{t('share.link')}</h3>
      <CopyRow text={share.receiverUrl} />

      {share.lanUrls && share.lanUrls.length > 0 && (
        <details>
          <summary>{t('share.lan')}</summary>
          <ul className="lan-list">
            {share.lanUrls.map((url) => <li key={url}><code>{url}</code></li>)}
          </ul>
        </details>
      )}

      <MetaRow pairs={[
        [t('meta.requests'), share.requestCount],
        [t('meta.gateway'), share.gateway],
        [t('meta.uptime'), uptime(share.startedAt)]
      ]} />

      <LogBox entries={share.log} />
    </div>
  );
}

export default function ShareCard({ data, ports, refresh }) {
  const { t } = useTranslation();
  const [target, setTarget] = useState('3000');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const start = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/shares', {
        method: 'POST',
        body: JSON.stringify({ target: target.trim() })
      });
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const stop = async (id) => {
    try {
      await api(`/api/shares/${id}`, { method: 'DELETE' });
      await refresh();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <span className="role-badge role-share">{t('badge.share')}</span>
        <h2>{t('share.title')}</h2>
      </div>

      <form onSubmit={start} autoComplete="off">
        <label htmlFor="share-target">{t('share.targetLabel')}</label>
        <input
          id="share-target"
          required
          placeholder="3000"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        />

        {ports.length > 0 && (
          <div className="chips">
            <span className="chips-label">{t('share.detected')}</span>
            {ports.map((port) => (
              <button key={port} type="button" className="chip" onClick={() => setTarget(String(port))}>
                {port}
              </button>
            ))}
          </div>
        )}

        <p className="hint">
          <Trans
            i18nKey="share.through"
            values={{ gateway: data.defaultGateway }}
            components={{ code: <code className="inline" /> }}
          />
        </p>

        <button className="primary" type="submit" disabled={busy}>{t('share.start')}</button>
      </form>

      {error && <div className="alert error">{error}</div>}

      <div className="list">
        {data.shares.length === 0
          ? <p className="empty">{t('share.empty')}</p>
          : data.shares.map((share) => <ShareEntry key={share.id} share={share} onStop={stop} />)}
      </div>
    </section>
  );
}
