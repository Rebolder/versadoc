import { useState, type FormEvent } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, TextField, Typography } from '@mui/material';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import { Navigate, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { useAuth } from '../auth';
import { htmlInput } from '../components/common';

export function homePath(isAdmin: boolean, canRead: boolean): string {
  if (canRead) return '/catalog';
  if (isAdmin) return '/admin';
  return '/no-access';
}

export function LoginPage() {
  const { user, login, notice, clearNotice, isAdmin, canRead } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ severity: 'error' | 'warning'; text: string } | null>(null);

  if (user) return <Navigate to={homePath(isAdmin, canRead)} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    clearNotice();
    try {
      await login(email.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setError({ severity: 'error', text: 'Неверный адрес электронной почты или пароль' });
      } else if (err instanceof ApiError && err.status === 429) {
        setError({
          severity: 'warning',
          text: 'Слишком много неудачных попыток входа. Вход заблокирован на 15 минут; повторите попытку позже.',
        });
      } else if (err instanceof ApiError && err.status === 0) {
        setError({ severity: 'error', text: 'Сервер недоступен. Проверьте подключение к сети и повторите попытку.' });
      } else if (err instanceof ApiError && err.status === 403) {
        setError({ severity: 'error', text: 'Учётная запись заблокирована. Обратитесь к администратору.' });
      } else {
        setError({ severity: 'error', text: 'Не удалось выполнить вход. Повторите попытку позже.' });
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', p: 2, width: '100%' }}>
      <Paper
        variant="outlined"
        component="main"
        sx={{
          width: 420,
          maxWidth: '100%',
          p: { xs: 3, sm: 4 },
          borderColor: 'divider',
          boxShadow: '0 18px 55px rgba(0, 0, 0, 0.32)',
          overflow: 'hidden',
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, mb: 0.75, color: 'primary.main' }}>
          <Box sx={{ display: 'grid', placeItems: 'center', width: 42, height: 42, borderRadius: 2.5, bgcolor: '#2A2A2A', color: 'primary.main' }}>
            <DescriptionOutlined fontSize="medium" aria-hidden />
          </Box>
          <Typography variant="h1" component="h1">
            VersaDoc
          </Typography>
        </Box>
        <Typography variant="h2" component="h2" sx={{ mb: 0.5 }}>
          Вход в систему
        </Typography>
        {notice && (
          <Alert severity="info" sx={{ mb: 2 }} data-testid="login-notice">
            {notice}
          </Alert>
        )}
        {error && (
          <Alert severity={error.severity} role="alert" sx={{ mb: 2 }} data-testid="login-error">
            {error.text}
          </Alert>
        )}
        <Box component="form" onSubmit={submit} noValidate sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <TextField
            label="Адрес электронной почты"
            type="email"
            autoComplete="username"
            autoFocus
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            slotProps={{ htmlInput: htmlInput('login-email') }}
          />
          <TextField
            label="Пароль"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            slotProps={{ htmlInput: htmlInput('login-password') }}
          />
          <Button
            type="submit"
            variant="contained"
            size="large"
            disabled={busy || !email.trim() || !password}
            data-testid="login-submit"
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}
          >
            {busy ? 'Вход…' : 'Войти'}
          </Button>
        </Box>
      </Paper>
    </Box>
  );
}
