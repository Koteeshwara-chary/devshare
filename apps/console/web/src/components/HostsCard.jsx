import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Typography from '@mui/material/Typography';
import { api } from '../api';
import { GhostButton } from './common';
import { Empty, Entry, EntryHead, EntryList, EntryTitle, Hint, Panel, PanelHead, RoleBadge } from './ui';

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
    <Panel wide>
      <PanelHead>
        <RoleBadge tone="hosts" label={t('badge.system')} />
        <Typography variant="h2">{t('hosts.title')}</Typography>
      </PanelHead>
      <Hint>{data.hostsPath}</Hint>

      <EntryList>
        {entries.length === 0
          ? <Empty>{t('hosts.empty')}</Empty>
          : entries.map((entry) => (
            <Entry key={`${entry.ip} ${entry.hostname}`}>
              <EntryHead sx={{ mb: 0 }}>
                <EntryTitle>{`${entry.ip}  ${entry.hostname}`}</EntryTitle>
                <Hint component="span" sx={{ m: 0 }}>
                  {entry.pid ? t('hosts.pid', { pid: entry.pid }) : t('hosts.untagged')}
                </Hint>
              </EntryHead>
            </Entry>
          ))}
      </EntryList>

      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      <GhostButton disabled={busy || entries.length === 0} onClick={clean}>
        {t('hosts.clean')}
      </GhostButton>
    </Panel>
  );
}
