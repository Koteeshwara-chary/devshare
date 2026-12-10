import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import Accordion from '@mui/material/Accordion';
import AccordionDetails from '@mui/material/AccordionDetails';
import AccordionSummary from '@mui/material/AccordionSummary';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Stack from '@mui/material/Stack';
import { styled } from '@mui/material/styles';
import { CodeBlock, LogLine, LogLines, MetaLabel, MetaList, MetaValue } from './ui';

/**
 * A code box plus a Copy button. The Clipboard API needs a secure context,
 * which a LAN address over plain http is not; there the text is selected
 * instead, so Ctrl+C still works.
 */
export function CopyRow({ text }) {
  const { t } = useTranslation();
  const codeRef = useRef(null);
  const timer = useRef(null);
  const [state, setState] = useState('copy');

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(codeRef.current);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      setState('selectToCopy');
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('copy'), 1600);
  };

  return (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'stretch' }}>
      <CodeBlock ref={codeRef}>{text}</CodeBlock>
      <Button variant="outlined" color="inherit" size="small" onClick={copy} sx={{ flex: 'none' }}>
        {t(`common.${state}`)}
      </Button>
    </Stack>
  );
}

export function MetaRow({ pairs }) {
  return (
    <MetaList>
      {pairs.map(([label, value]) => (
        <Box key={label}>
          <MetaLabel>{label}</MetaLabel>
          <MetaValue>{String(value)}</MetaValue>
        </Box>
      ))}
    </MetaList>
  );
}

export function LogBox({ entries }) {
  const { t } = useTranslation();
  return (
    <LogLines>
      {!entries || entries.length === 0
        ? <LogLine>{t('common.noTraffic')}</LogLine>
        // Log lines are not unique, so position is the only stable key.
        // eslint-disable-next-line react/no-array-index-key
        : entries.map((entry, index) => <LogLine key={index}>{entry.text}</LogLine>)}
    </LogLines>
  );
}

/** "42s", "5m", "3h" - through the translation files, so units can change. */
export function useUptime() {
  const { t } = useTranslation();
  return (timestamp) => {
    const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
    if (seconds < 60) return t('duration.seconds', { count: seconds });
    if (seconds < 3600) return t('duration.minutes', { count: Math.floor(seconds / 60) });
    return t('duration.hours', { count: Math.floor(seconds / 3600) });
  };
}

/** A small outlined button that turns red on hover: Stop, Remove... */
export const GhostButton = styled((props) => (
  <Button variant="outlined" color="inherit" size="small" {...props} />
))(({ theme }) => {
  const palette = (theme.vars || theme).palette;
  return {
    color: palette.text.secondary,
    borderColor: palette.divider,
    fontWeight: 400,
    '&:hover': { color: palette.error.main, borderColor: palette.error.main }
  };
});

/** A Stop button that disables itself while its request is in flight. */
export function StopButton({ onStop }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const click = async () => {
    setBusy(true);
    const ok = await onStop();
    if (!ok) setBusy(false); // on success the entry disappears anyway
  };
  return (
    <GhostButton disabled={busy} onClick={click} sx={{ ml: 'auto' }}>
      {t('common.stop')}
    </GhostButton>
  );
}

/**
 * A collapsed section with a one-line summary, for things most people never
 * need. `divided` draws a rule above it, to set it apart from the card.
 */
export function Expandable({ summary, divided = false, children }) {
  return (
    <Accordion
      disableGutters
      elevation={0}
      square
      sx={(theme) => ({
        mt: divided ? 2 : 1,
        bgcolor: 'transparent',
        '&::before': { display: 'none' },
        ...(divided && { borderTop: `1px solid ${(theme.vars || theme).palette.divider}`, pt: 1 })
      })}
    >
      <AccordionSummary
        sx={{
          minHeight: 0,
          px: 0,
          fontSize: '0.85rem',
          fontWeight: divided ? 600 : 400,
          color: divided ? 'text.primary' : 'text.secondary',
          '& .MuiAccordionSummary-content': { my: 0.5 }
        }}
      >
        {summary}
      </AccordionSummary>
      <AccordionDetails sx={{ px: 0, pt: 0.5, pb: 0 }}>{children}</AccordionDetails>
    </Accordion>
  );
}
