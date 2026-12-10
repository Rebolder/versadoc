import type { ReactNode } from 'react';
import { Box, Typography } from '@mui/material';

/** Единая структура: центральная область и контекстная панель справа. */
export function PageLayout({
  sidebar,
  sidebarLabel,
  title,
  actions,
  children,
  sidebarWidth = 248,
}: {
  sidebar?: ReactNode;
  sidebarLabel?: string;
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  sidebarWidth?: number;
}) {
  return (
    <Box
      sx={{
        display: 'flex',
        flex: 1,
        minHeight: 0,
        minWidth: 0,
        height: '100%',
        alignItems: 'stretch',
        flexDirection: { xs: 'column', md: 'row' },
        overflowY: 'auto',
        overflowX: 'hidden',
      }}
    >
      <Box component="section" sx={{ flex: 1, minWidth: 0, maxWidth: 1400, mx: 'auto', p: { xs: 1.5, sm: 2.5 }, overflow: 'visible' }}>
        {(title || actions) && (
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, mb: 2.5, flexWrap: 'wrap' }}>
            {typeof title === 'string' ? (
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                <Typography variant="h1" component="h1">
                  {title}
                </Typography>
              </Box>
            ) : (
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                {title}
              </Box>
            )}
            {actions && <Box sx={{ display: 'flex', gap: 1 }}>{actions}</Box>}
          </Box>
        )}
        {children}
      </Box>
      {sidebar && (
        <Box
          component="aside"
          aria-label={sidebarLabel ?? 'Фильтры и навигация'}
          data-testid="sidebar"
          sx={{
            width: { xs: 'auto', md: sidebarWidth },
            flexShrink: 0,
            bgcolor: { xs: 'transparent', md: 'background.paper' },
            borderLeft: { xs: 0, md: '1px solid' },
            borderTop: { xs: '1px solid', md: 0 },
            borderColor: 'divider',
            p: 2,
            overflow: 'visible',
          }}
        >
          {sidebar}
        </Box>
      )}
    </Box>
  );
}

export function SideTitle({ children }: { children: ReactNode }) {
  return (
    <Typography variant="h6" component="h2" sx={{ textTransform: 'uppercase', letterSpacing: 0.4, color: 'text.secondary', mb: 1.5 }}>
      {children}
    </Typography>
  );
}
