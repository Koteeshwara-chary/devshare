import { createTheme } from '@mui/material/styles';

/**
 * The console's look, as one MUI theme. Light and dark follow the operating
 * system (`prefers-color-scheme`), as the old stylesheet did; every colour is
 * emitted as a CSS variable, so switching needs no re-render.
 *
 * Beyond MUI's own palette keys:
 *   code    - background of code boxes and chips
 *   tint    - soft backgrounds behind the status dots
 *   badge   - the Share / Receive / System role badges
 */
export const MONO = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';

const light = {
  primary: { main: '#2563eb', contrastText: '#ffffff' },
  success: { main: '#15803d' },
  warning: { main: '#b45309' },
  error: { main: '#b91c1c' },
  background: { default: '#f6f8fb', paper: '#ffffff' },
  text: { primary: '#16202f', secondary: '#5d6b80' },
  divider: '#dde4ee',
  code: { main: '#f1f5fa' },
  tint: { ok: '#e9f8ef', warn: '#fdf4e3', err: '#fdecec' },
  badge: {
    share: { bg: '#e3edff', fg: '#1e40af' },
    receive: { bg: '#e7f6ed', fg: '#166534' },
    hosts: { bg: '#efe6fb', fg: '#5b21b6' }
  }
};

const dark = {
  primary: { main: '#5b8cff', contrastText: '#0b1220' },
  success: { main: '#4ade80' },
  warning: { main: '#fbbf24' },
  error: { main: '#f87171' },
  background: { default: '#0e1420', paper: '#161e2d' },
  text: { primary: '#e6ecf5', secondary: '#9aa8bd' },
  divider: '#2a3448',
  code: { main: '#0f1724' },
  tint: { ok: '#16281d', warn: '#2a2314', err: '#2c1818' },
  badge: {
    share: { bg: '#1d2c4d', fg: '#a8c4ff' },
    receive: { bg: '#15301f', fg: '#8ee0ab' },
    hosts: { bg: '#2a1f42', fg: '#c9b1f5' }
  }
};

const theme = createTheme({
  cssVariables: { colorSchemeSelector: 'media' },
  colorSchemes: { light: { palette: light }, dark: { palette: dark } },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    h1: { fontSize: '1.9rem', fontWeight: 700, letterSpacing: '-0.02em' },
    h2: { fontSize: '1.15rem', fontWeight: 700 },
    h3: { fontSize: '0.95rem', fontWeight: 700 },
    body1: { lineHeight: 1.55 },
    button: { textTransform: 'none', fontWeight: 600 }
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
    MuiLink: { defaultProps: { underline: 'hover' } }
  }
});

export default theme;
