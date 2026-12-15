import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { CopyRow, Expandable } from './common';
import { CardGrid, Hint, InlineCode, Panel, PanelHead, RoleBadge } from './ui';

/**
 * The key from whatever was pasted: a bare key, or a whole share link
 * (https://gateway/s/KEY), which people paste here just as often.
 */
export const keyFrom = (value) => {
  const match = /\/s\/([^/?#]+)/.exec(value);
  return match ? decodeURIComponent(match[1]) : value.trim();
};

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
        `/__devshare/api/resolve?key=${encodeURIComponent(keyFrom(key))}`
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
    <CardGrid>
      <Panel>
        <PanelHead>
          <RoleBadge tone="receive" label={t('badge.receive')} />
          <Typography variant="h2">{t('welcome.receiveTitle')}</Typography>
        </PanelHead>
        <Stack component="form" spacing={2} onSubmit={open} autoComplete="off">
          <TextField
            id="welcome-key"
            required
            label={t('welcome.keyLabel')}
            placeholder={t('welcome.keyPlaceholder')}
            value={key}
            onChange={(event) => setKey(event.target.value)}
            slotProps={{ htmlInput: { spellCheck: false } }}
          />
          <Button variant="contained" type="submit" fullWidth disabled={busy}>
            {t('welcome.open')}
          </Button>
        </Stack>
        <Hint>{t('welcome.linkHint')}</Hint>
        {error && <Alert severity="error">{error}</Alert>}
      </Panel>

      <Panel>
        <PanelHead>
          <RoleBadge tone="share" label={t('badge.share')} />
          <Typography variant="h2">{t('welcome.shareTitle')}</Typography>
        </PanelHead>
        <Hint>
          <Trans i18nKey="welcome.shareIntro" components={{ code: <InlineCode /> }} />
        </Hint>
        <CopyRow text={command} />
        <Hint>
          <Trans i18nKey="welcome.shareOutro" components={{ strong: <Box component="strong" sx={{ fontWeight: 700 }} /> }} />
        </Hint>
        <Expandable divided summary={t('welcome.clone')}>
          <CopyRow text={cloneCommand} />
        </Expandable>
      </Panel>
    </CardGrid>
  );
}
