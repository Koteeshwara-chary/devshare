import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { api } from '../api';
import { LogBox, MetaRow, StopButton, useUptime } from './common';

function ReceiveEntry({ receive, onStop }) {
  const { t } = useTranslation();
  const uptime = useUptime();

  return (
    <div className="entry">
      <div className="entry-head">
        <span className={`dot ${receive.status}`} />
        <span className="entry-title">{receive.localUrl}</span>
        <StopButton onStop={() => onStop(receive.id)} />
      </div>

      <a href={receive.localUrl} target="_blank" rel="noopener noreferrer">
        {t('receive.open', { url: receive.localUrl })}
      </a>

      {receive.clearedStale && receive.clearedStale.length > 0 && (
        <p className="hint">{t('receive.clearedStale', { hosts: receive.clearedStale.join(', ') })}</p>
      )}
      {receive.error && <div className="alert error">{receive.error}</div>}

      <MetaRow pairs={[
        [t('meta.requests'), receive.requestCount],
        [t('meta.hostname'), receive.hostname || '—'],
        [t('meta.gateway'), receive.gateway],
        [t('meta.uptime'), uptime(receive.startedAt)]
      ]} />

      <LogBox entries={receive.log} />
    </div>
  );
}

/**
 * Button labels for each question the console can ask before receiving.
 * Each answer is kept, so answering a second question does not undo the
 * first.
 */
const CONFIRM_LABELS = {
  public: { yes: 'receive.confirm.publicYes', no: 'receive.confirm.publicNo' },
  mkcert: { yes: 'receive.confirm.mkcertYes', no: 'receive.confirm.mkcertNo' }
};

export default function ReceiveCard({ data, refresh }) {
  const { t } = useTranslation();
  const [link, setLink] = useState('');
  const [port, setPort] = useState('3000');
  const [portTouched, setPortTouched] = useState(false);
  const [host, setHost] = useState('');
  const [https, setHttps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // { answers, kind, message } while a question is waiting for an answer.
  const [pending, setPending] = useState(null);

  // A hostname implies 80 (or 443 for HTTPS) unless the user picked a port.
  useEffect(() => {
    if (portTouched) return;
    setPort(host.trim() ? (https ? '443' : '80') : '3000');
  }, [host, https, portTouched]);

  const submit = async (answers = {}) => {
    setBusy(true);
    setError('');
    const body = {
      link: link.trim(),
      port: port.trim() || undefined,
      hostname: host.trim() || undefined,
      https,
      confirmPublic: Boolean(answers.public),
      installMkcert: typeof answers.mkcert === 'boolean' ? answers.mkcert : undefined
    };

    try {
      await api('/api/receives', { method: 'POST', body: JSON.stringify(body) });
      setPending(null);
      await refresh();
    } catch (err) {
      if (err.needsConfirmation) {
        setPending({ answers, kind: err.confirm || 'public', message: err.message });
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  };

  const answer = (yes) => {
    const { answers, kind } = pending;
    setPending(null);
    if (yes) submit({ ...answers, [kind]: true });
    // Declining mkcert still receives, just with a self-signed certificate.
    else if (kind === 'mkcert') submit({ ...answers, mkcert: false });
  };

  const stop = async (id) => {
    try {
      await api(`/api/receives/${id}`, { method: 'DELETE' });
      await refresh();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    }
  };

  const adminHint = data.canWriteHosts
    ? t('receive.adminWritable')
    : data.platform === 'win32' ? t('receive.adminWindows') : t('receive.adminPassword');

  const labels = pending ? (CONFIRM_LABELS[pending.kind] || CONFIRM_LABELS.public) : null;

  return (
    <section className="card">
      <div className="card-head">
        <span className="role-badge role-receive">{t('badge.receive')}</span>
        <h2>{t('receive.title')}</h2>
      </div>

      <form
        autoComplete="off"
        onSubmit={(event) => { event.preventDefault(); setPending(null); submit({}); }}
      >
        <label htmlFor="receive-link">{t('receive.linkLabel')}</label>
        <input
          id="receive-link"
          required
          spellCheck="false"
          placeholder={t('receive.linkPlaceholder')}
          value={link}
          onChange={(event) => setLink(event.target.value)}
        />

        <label htmlFor="receive-port">{t('receive.portLabel')}</label>
        <input
          id="receive-port"
          type="number"
          min="1"
          max="65535"
          value={port}
          onChange={(event) => { setPortTouched(true); setPort(event.target.value); }}
        />

        <label htmlFor="receive-host">
          {t('receive.hostLabel')} <span className="optional">{t('common.optional')}</span>
        </label>
        <input
          id="receive-host"
          spellCheck="false"
          placeholder={t('receive.hostPlaceholder')}
          value={host}
          onChange={(event) => setHost(event.target.value)}
        />
        <p className="hint">
          <Trans i18nKey="receive.hostHint" components={{ code: <code className="inline" /> }} />
        </p>
        {host.trim() && <p className="hint">{adminHint}</p>}

        <label className="check">
          <input type="checkbox" checked={https} onChange={(event) => setHttps(event.target.checked)} />
          {t('receive.https')}
        </label>
        <p className="hint">
          <Trans i18nKey="receive.httpsHint" components={{ code: <code className="inline" /> }} />
        </p>

        <button className="primary" type="submit" disabled={busy}>{t('receive.start')}</button>
      </form>

      {error && <div className="alert error">{error}</div>}

      {pending && (
        <div className="alert warn">
          <p>
            {pending.kind === 'public'
              ? t('receive.continue', { message: pending.message })
              : pending.message}
          </p>
          <div className="confirm-actions">
            <button className="danger" type="button" onClick={() => answer(true)}>{t(labels.yes)}</button>
            <button className="ghost" type="button" onClick={() => answer(false)}>{t(labels.no)}</button>
          </div>
        </div>
      )}

      <div className="list">
        {data.receives.length === 0
          ? <p className="empty">{t('receive.empty')}</p>
          : data.receives.map((receive) => (
            <ReceiveEntry key={receive.id} receive={receive} onStop={stop} />
          ))}
      </div>
    </section>
  );
}
