import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { api } from '../api';
import { CopyRow, Expandable, LogBox, MetaRow, StopButton, useUptime } from './common';
import {
  Empty, Entry, EntryHead, EntryList, EntryTitle, Hint, InlineCode, Panel, PanelHead,
  RoleBadge, StatusDot
} from './ui';

function ShareEntry({ share, onStop }) {
  const { t } = useTranslation();
  const uptime = useUptime();

  return (
    <Entry>
      <EntryHead>
        <StatusDot status={share.status} />
        <EntryTitle>{share.localUrl}</EntryTitle>
        <StopButton onStop={() => onStop(share.id)} />
      </EntryHead>

      <Hint>{t(`share.status.${share.status}`, { defaultValue: share.status })}</Hint>
      {share.error && <Alert severity="error" sx={{ mb: 2 }}>{share.error}</Alert>}

      <Typography variant="h3" sx={{ mb: 0.75 }}>{t('share.link')}</Typography>
      <CopyRow text={share.receiverUrl} />

      {share.shareKey && (
        <>
          <Typography variant="h3" sx={{ mt: 1.5, mb: 0.75 }}>{t('share.key')}</Typography>
          <CopyRow text={share.shareKey} />
          <Hint sx={{ mb: 0 }}>{t('share.keyHint')}</Hint>
        </>
      )}

      {share.lanUrls && share.lanUrls.length > 0 && (
        <Expandable summary={t('share.lan')}>
          <List dense disablePadding>
            {share.lanUrls.map((url) => (
              <ListItem key={url} disableGutters sx={{ py: 0.25 }}>
                <InlineCode>{url}</InlineCode>
              </ListItem>
            ))}
          </List>
        </Expandable>
      )}

      <MetaRow pairs={[
        [t('meta.requests'), share.requestCount],
        [t('meta.gateway'), share.gateway],
        [t('meta.uptime'), uptime(share.startedAt)]
      ]} />

      <LogBox entries={share.log} />
    </Entry>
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
    <Panel>
      <PanelHead>
        <RoleBadge tone="share" label={t('badge.share')} />
        <Typography variant="h2">{t('share.title')}</Typography>
      </PanelHead>

      <Stack component="form" spacing={1.5} onSubmit={start} autoComplete="off">
        <TextField
          id="share-target"
          required
          label={t('share.targetLabel')}
          placeholder="3000"
          value={target}
          onChange={(event) => setTarget(event.target.value)}
        />

        {ports.length > 0 && (
          <Stack direction="row" spacing={0.75} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
            <Typography variant="caption" color="text.secondary">{t('share.detected')}</Typography>
            {ports.map((port) => (
              <Chip
                key={port}
                size="small"
                variant="outlined"
                label={port}
                onClick={() => setTarget(String(port))}
              />
            ))}
          </Stack>
        )}

        <Hint sx={{ m: 0 }}>
          <Trans
            i18nKey="share.through"
            values={{ gateway: data.defaultGateway }}
            components={{ code: <InlineCode /> }}
          />
        </Hint>

        <Button variant="contained" type="submit" fullWidth disabled={busy}>{t('share.start')}</Button>
      </Stack>

      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}

      <EntryList>
        {data.shares.length === 0
          ? <Empty>{t('share.empty')}</Empty>
          : data.shares.map((share) => <ShareEntry key={share.id} share={share} onStop={stop} />)}
      </EntryList>
    </Panel>
  );
}
