import Box from '@mui/material/Box';
import Chip from '@mui/material/Chip';
import Container from '@mui/material/Container';
import Paper from '@mui/material/Paper';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { styled } from '@mui/material/styles';
import { MONO } from '../theme';

/**
 * The page's building blocks, styled once here so the cards only describe
 * what is on them. Colours come from the theme (src/theme.js), never from
 * literals, so light and dark both work.
 */

const palette = (theme) => (theme.vars || theme).palette;

/** Centres content at the page's reading width. */
export const Wrap = styled((props) => <Container maxWidth={false} {...props} />)({
  maxWidth: '68rem'
});

export const Masthead = styled((props) => <Box component="header" {...props} />)({
  padding: '2.5rem 0 1.75rem'
});

/** Cards side by side, wrapping to one column on narrow screens. */
export const CardGrid = styled((props) => <Wrap component="main" {...props} />)({
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(20rem, 1fr))',
  gap: '1.25rem',
  alignItems: 'start'
});

export const Panel = styled(
  (props) => <Paper component="section" variant="outlined" {...props} />,
  { shouldForwardProp: (prop) => prop !== 'wide' }
)(({ wide }) => ({
  padding: '1.5rem',
  borderRadius: 12,
  ...(wide && { gridColumn: '1 / -1' })
}));

export const PanelHead = styled((props) => <Stack direction="row" {...props} />)({
  alignItems: 'center',
  gap: '0.6rem',
  flexWrap: 'wrap',
  marginBottom: '1.1rem'
});

/** "SHARE" / "RECEIVE" / "SYSTEM" pill. `tone` picks the colour. */
export const RoleBadge = styled(
  (props) => <Chip size="small" {...props} />,
  { shouldForwardProp: (prop) => prop !== 'tone' }
)(({ theme, tone }) => ({
  height: 'auto',
  padding: '0.2rem 0',
  fontSize: '0.7rem',
  fontWeight: 700,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  backgroundColor: palette(theme).badge[tone].bg,
  color: palette(theme).badge[tone].fg
}));

/** Secondary explanatory text under a field or heading. */
export const Hint = styled((props) => <Typography variant="body2" {...props} />)(({ theme }) => ({
  color: palette(theme).text.secondary,
  fontSize: '0.85rem',
  margin: '0.4rem 0 0.9rem'
}));

export const Empty = styled((props) => <Typography variant="body2" {...props} />)(({ theme }) => ({
  color: palette(theme).text.secondary,
  fontSize: '0.86rem',
  padding: '0.5rem 0 0.9rem'
}));

/** Code inside a sentence. Also the `<code>` tag in translated text. */
export const InlineCode = styled('code')(({ theme }) => ({
  fontFamily: MONO,
  backgroundColor: palette(theme).code.main,
  borderRadius: 5,
  padding: '0.1rem 0.35rem',
  fontSize: '0.85em',
  wordBreak: 'break-all'
}));

/** A block of code on its own line, e.g. a command to copy. */
export const CodeBlock = styled('code')(({ theme }) => ({
  flex: 1,
  minWidth: 0,
  backgroundColor: palette(theme).code.main,
  border: `1px solid ${palette(theme).divider}`,
  borderRadius: 8,
  padding: '0.55rem 0.65rem',
  fontSize: '0.82rem',
  fontFamily: MONO,
  overflowX: 'auto',
  whiteSpace: 'pre'
}));

const DOT_TONES = {
  online: 'ok', serving: 'ok',
  pending: 'warn', connecting: 'warn', reconnecting: 'warn',
  offline: 'err', failed: 'err', stopped: 'err'
};

const TONE_COLOUR = { ok: 'success', warn: 'warning', err: 'error' };

/** A coloured status light. `status` is the share or receive status. */
export const StatusDot = styled(Box, { shouldForwardProp: (prop) => prop !== 'status' })(
  ({ theme, status }) => {
    const tone = DOT_TONES[status];
    const colours = palette(theme);
    return {
      width: '0.6rem',
      height: '0.6rem',
      borderRadius: '50%',
      flex: 'none',
      backgroundColor: tone ? colours[TONE_COLOUR[tone]].main : colours.text.secondary,
      ...(tone && { boxShadow: `0 0 0 3px ${colours.tint[tone]}` })
    };
  }
);

/** The list under each card: one Entry per share, receive or hosts line. */
export const EntryList = styled(Box)({ marginTop: '1.1rem' });

export const Entry = styled((props) => <Paper variant="outlined" {...props} />)(({ theme }) => ({
  borderRadius: 12,
  padding: '0.9rem 1rem',
  marginBottom: '0.75rem',
  backgroundColor: palette(theme).background.default
}));

export const EntryHead = styled((props) => <Stack direction="row" {...props} />)({
  alignItems: 'center',
  gap: '0.5rem',
  flexWrap: 'wrap',
  marginBottom: '0.6rem'
});

export const EntryTitle = styled((props) => <Typography component="span" {...props} />)({
  fontWeight: 600,
  fontSize: '0.95rem',
  wordBreak: 'break-all'
});

/** Pushes whatever follows it to the end of a row. */
export const Spacer = styled(Box)({ marginLeft: 'auto' });

export const MetaList = styled((props) => <Stack component="dl" direction="row" {...props} />)(
  ({ theme }) => ({
    flexWrap: 'wrap',
    gap: '1.25rem',
    margin: '0.75rem 0 0',
    paddingTop: '0.7rem',
    borderTop: `1px solid ${palette(theme).divider}`
  })
);

export const MetaLabel = styled((props) => <Typography component="dt" variant="overline" {...props} />)(
  ({ theme }) => ({
    fontSize: '0.72rem',
    lineHeight: 1.4,
    letterSpacing: '0.05em',
    color: palette(theme).text.secondary
  })
);

export const MetaValue = styled((props) => <Typography component="dd" variant="body2" {...props} />)({
  margin: '0.15rem 0 0',
  fontSize: '0.9rem',
  wordBreak: 'break-all'
});

export const LogLines = styled(Box)(({ theme }) => ({
  marginTop: '0.7rem',
  maxHeight: '9rem',
  overflowY: 'auto',
  fontFamily: MONO,
  fontSize: '0.76rem',
  color: palette(theme).text.secondary,
  borderTop: `1px solid ${palette(theme).divider}`,
  paddingTop: '0.5rem'
}));

export const LogLine = styled(Box)({
  padding: '0.1rem 0',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
  textOverflow: 'ellipsis'
});
