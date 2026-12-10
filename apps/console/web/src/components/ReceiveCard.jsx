import { useEffect, useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import Link from '@mui/material/Link';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { api } from '../api';
import { GhostButton, LogBox, MetaRow, StopButton, useUptime } from './common';
import {
  Empty, Entry, EntryHead, EntryList, EntryTitle, Hint, InlineCode, Panel, PanelHead,
  RoleBadge, StatusDot
} from './ui';

function ReceiveEntry({ receive, onStop }) {
  const { t } = useTranslation();
  const uptime = useUptime();

  return (
    <Entry>
      <EntryHead>
        <StatusDot status={receive.status} />
        <EntryTitle>{receive.localUrl}</EntryTitle>
        <StopButton onStop={() => onStop(receive.id)} />
      </EntryHead>

      <Link href={receive.localUrl} target="_blank" rel="noopener noreferrer">
        {t('receive.open', { url: receive.localUrl })}
      </Link>

      {receive.clearedStale && receive.clearedStale.length > 0 && (
        <Hint>{t('receive.clearedStale', { hosts: receive.clearedStale.join(', ') })}</Hint>
      )}
      {receive.error && <Alert severity="error" sx={{ my: 1 }}>{receive.error}</Alert>}

      <MetaRow pairs={[
        [t('meta.requests'), receive.requestCount],
        [t('meta.hostname'), receive.hostname || '—'],
        [t('meta.gateway'), receive.gateway],
        [t('meta.uptime'), uptime(receive.startedAt)]
      ]} />

      <LogBox entries={receive.log} />
    </Entry>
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
    <Panel>
      <PanelHead>
        <RoleBadge tone="receive" label={t('badge.receive')} />
        <Typography variant="h2">{t('receive.title')}</Typography>
      </PanelHead>

      <Stack
        component="form"
        spacing={2}
        autoComplete="off"
        onSubmit={(event) => { event.preventDefault(); setPending(null); submit({}); }}
      >
        <TextField
          id="receive-link"
          required
          label={t('receive.linkLabel')}
          placeholder={t('receive.linkPlaceholder')}
          value={link}
          onChange={(event) => setLink(event.target.value)}
          slotProps={{ htmlInput: { spellCheck: false } }}
        />

        <TextField
          id="receive-port"
          type="number"
          label={t('receive.portLabel')}
          value={port}
          onChange={(event) => { setPortTouched(true); setPort(event.target.value); }}
          slotProps={{ htmlInput: { min: 1, max: 65535 } }}
        />

        <TextField
          id="receive-host"
          label={`${t('receive.hostLabel')} (${t('common.optional')})`}
          placeholder={t('receive.hostPlaceholder')}
          value={host}
          onChange={(event) => setHost(event.target.value)}
          slotProps={{ htmlInput: { spellCheck: false } }}
          helperText={(
            <>
              <Trans i18nKey="receive.hostHint" components={{ code: <InlineCode /> }} />
              {host.trim() && <Box component="span" sx={{ display: 'block', mt: 0.5 }}>{adminHint}</Box>}
            </>
          )}
        />

        <Box>
          <FormControlLabel
            control={<Checkbox size="small" checked={https} onChange={(event) => setHttps(event.target.checked)} />}
            label={t('receive.https')}
            slotProps={{ typography: { fontWeight: 600, fontSize: '0.9rem' } }}
          />
          <Hint sx={{ mt: 0, mb: 0 }}>
            <Trans i18nKey="receive.httpsHint" components={{ code: <InlineCode /> }} />
          </Hint>
        </Box>

        <Button variant="contained" type="submit" fullWidth disabled={busy}>{t('receive.start')}</Button>
      </Stack>

      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}

      {pending && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          <Typography variant="body2" sx={{ mb: 1 }}>
            {pending.kind === 'public'
              ? t('receive.continue', { message: pending.message })
              : pending.message}
          </Typography>
          <Stack direction="row" spacing={1}>
            <Button variant="contained" color="error" size="small" onClick={() => answer(true)}>
              {t(labels.yes)}
            </Button>
            <GhostButton onClick={() => answer(false)}>{t(labels.no)}</GhostButton>
          </Stack>
        </Alert>
      )}

      <EntryList>
        {data.receives.length === 0
          ? <Empty>{t('receive.empty')}</Empty>
          : data.receives.map((receive) => (
            <ReceiveEntry key={receive.id} receive={receive} onStop={stop} />
          ))}
      </EntryList>
    </Panel>
  );
}
