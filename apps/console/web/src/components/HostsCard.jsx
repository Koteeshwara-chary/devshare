import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';

export default function HostsCard({ data, refresh }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const entries = data.hostsEntries || [];

  const clean = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/api/hosts/clean', { method: 'POST' });
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card span-all">
      <div className="card-head">
        <span className="role-badge role-hosts">{t('badge.system')}</span>
        <h2>{t('hosts.title')}</h2>
      </div>
      <p className="hint">{data.hostsPath}</p>

      <div className="list">
        {entries.length === 0
          ? <p className="empty">{t('hosts.empty')}</p>
          : entries.map((entry) => (
            <div className="entry" key={`${entry.ip} ${entry.hostname}`}>
              <div className="entry-head">
                <span className="entry-title">{`${entry.ip}  ${entry.hostname}`}</span>
                <span className="hint">
                  {entry.pid ? t('hosts.pid', { pid: entry.pid }) : t('hosts.untagged')}
                </span>
              </div>
            </div>
          ))}
      </div>

      {error && <div className="alert error">{error}</div>}
      <button className="ghost" type="button" disabled={busy || entries.length === 0} onClick={clean}>
        {t('hosts.clean')}
      </button>
    </section>
  );
}
