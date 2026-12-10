import { createTheme } from '@mui/material/styles';

export const FONT_STACK =
  '"Arial", "Helvetica Neue", "Segoe UI", ui-sans-serif, system-ui, sans-serif';
export const MONO_STACK = 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';

export const ACCENT = '#8AB4F8';
const COOL_ACCENT = '#8AB4F8';

export const theme = createTheme({
  palette: {
    mode: 'dark',
    primary: { main: ACCENT, dark: '#6589B7', light: '#B6D0F4', contrastText: '#191919' },
    secondary: { main: COOL_ACCENT, dark: '#6589B7', light: '#B6D0F4', contrastText: '#191919' },
    error: { main: '#F28B82' },
    warning: { main: '#E8B96C' },
    success: { main: '#81C995' },
    info: { main: COOL_ACCENT },
    background: { default: '#191919', paper: '#222222' },
    text: { primary: '#E8E6E3', secondary: '#A6A39F' },
    divider: '#3B3B3B',
  },
  shape: { borderRadius: 10 },
  typography: {
    fontFamily: FONT_STACK,
    fontSize: 14,
    body1: { lineHeight: 1.65, letterSpacing: '0.005em' },
    body2: { lineHeight: 1.6, letterSpacing: '0.005em' },
    h1: { fontSize: '1.6rem', fontWeight: 700, letterSpacing: '-0.025em' },
    h2: { fontSize: '1.3rem', fontWeight: 700, letterSpacing: '-0.015em' },
    h3: { fontSize: '1.1rem', fontWeight: 650 },
    h4: { fontSize: '1rem', fontWeight: 650 },
    h5: { fontSize: '0.95rem', fontWeight: 650 },
    h6: { fontSize: '0.875rem', fontWeight: 650 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: { backgroundColor: '#191919', color: '#E8E6E3', fontSynthesis: 'none', textRendering: 'optimizeLegibility', WebkitFontSmoothing: 'antialiased', MozOsxFontSmoothing: 'grayscale' },
        ':focus-visible': { outline: `2px solid ${ACCENT}`, outlineOffset: 2 },
        '::selection': { backgroundColor: 'rgba(138, 180, 248, 0.32)' },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: { borderRadius: 8, transition: 'background-color 140ms ease, transform 140ms ease', '&:active': { transform: 'translateY(1px)' } },
        contained: { boxShadow: '0 2px 8px rgba(0, 0, 0, 0.24)' },
      },
    },
    MuiPaper: { defaultProps: { elevation: 0 }, styleOverrides: { root: { backgroundImage: 'none' } } },
    MuiTextField: { defaultProps: { size: 'small', fullWidth: true } },
    MuiTable: { defaultProps: { size: 'small' } },
    MuiTableCell: {
      styleOverrides: {
        root: { padding: '6px 8px', borderBottomColor: '#3B3B3B' },
        head: { fontWeight: 650, backgroundColor: '#2A2A2A', color: '#E8E6E3', whiteSpace: 'nowrap' },
      },
    },
    MuiTableRow: {
      styleOverrides: {
        root: { '&.MuiTableRow-hover:hover': { backgroundColor: '#2B2B2B' } },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          backgroundColor: '#222222',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: '#454545' },
          '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#6A625D' },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: ACCENT },
        },
      },
    },
    MuiMenu: { styleOverrides: { paper: { backgroundColor: '#252525', border: '1px solid #3B3B3B' } } },
    MuiDialog: { styleOverrides: { paper: { backgroundColor: '#222222', border: '1px solid #3B3B3B' } } },
    MuiChip: { styleOverrides: { root: { fontWeight: 500 } } },
    MuiTab: { styleOverrides: { root: { textTransform: 'none', fontWeight: 500, color: '#A6A39F', '&.Mui-selected': { color: '#E8E6E3' } } } },
    MuiLink: { defaultProps: { underline: 'hover' } },
  },
});
