import { Box, ButtonBase, Chip, Paper, Typography } from '@mui/material';
import FiberManualRecord from '@mui/icons-material/FiberManualRecord';
import type { VersionSummary } from '../api/types';
import { StatusChip } from './common';
import { formatDateTime } from '../util/format';

const NODE_COLOR = {
  PUBLISHED: '#25816F',
  DRAFT: '#6C88A5',
  REPLACED: '#84939A',
} as const;

const DARK_NODE_COLOR = {
  PUBLISHED: '#79B895',
  DRAFT: '#9BB9D8',
  REPLACED: '#9B9B9B',
} as const;

export function VersionHistoryGraph({
  versions,
  currentVersionId,
  selectedVersionId,
  onSelect,
  dark = true,
}: {
  versions: VersionSummary[];
  currentVersionId: number | null;
  selectedVersionId: number | null;
  onSelect: (versionId: number) => void;
  dark?: boolean;
}) {
  if (versions.length === 0) return null;

  return (
    <Box
      component="section"
      aria-label="Граф истории версий"
      data-testid="version-history-graph"
      sx={{
        mx: { xs: 1.5, sm: 2 },
        my: 2,
        p: { xs: 1.5, sm: 2 },
        borderRadius: 2,
        border: `1px solid ${dark ? '#363636' : 'rgba(37,109,112,0.14)'}`,
        background: dark ? '#202020' : '#F5F7F9',
        color: dark ? '#E8E6E3' : undefined,
        '& .MuiTypography-root': dark ? { color: '#E8E6E3' } : undefined,
        '@keyframes graphEnter': {
          from: { opacity: 0, transform: 'translateY(8px)' },
          to: { opacity: 1, transform: 'translateY(0)' },
        },
        '@keyframes traceLine': {
          from: { transform: 'scaleY(0)', transformOrigin: 'top' },
          to: { transform: 'scaleY(1)', transformOrigin: 'top' },
        },
        '@keyframes nodePulse': {
          '0%': { opacity: 0.45, transform: 'scale(0.85)' },
          '100%': { opacity: 0, transform: 'scale(1.7)' },
        },
        '@media (prefers-reduced-motion: reduce)': {
          '& *, & *::before': { animationDuration: '0.01ms !important', animationIterationCount: '1 !important' },
        },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap', mb: 1.5 }}>
        <Box>
          <Typography variant="h3" component="h3">
            Граф истории
          </Typography>
        </Box>
        <Chip
          size="small"
          label={`${versions.length} ${versions.length === 1 ? 'версия' : versions.length < 5 ? 'версии' : 'версий'}`}
          sx={{ bgcolor: dark ? '#303030' : '#E8F3F1', color: dark ? '#C0BEBA' : '#256D70', fontWeight: 700 }}
        />
      </Box>

      <Box component="ol" aria-label="Версии документа от новых к старым" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {versions.map((version, index) => {
          const isCurrent = version.versionId === currentVersionId && version.status === 'PUBLISHED';
          const isSelected = version.versionId === selectedVersionId;
          const color = dark ? DARK_NODE_COLOR[version.status] : NODE_COLOR[version.status];

          return (
            <Box
              component="li"
              key={version.versionId}
              data-testid={`history-graph-node-${version.versionId}`}
              sx={{
                display: 'grid',
                gridTemplateColumns: '30px minmax(0, 1fr)',
                columnGap: 1.25,
                position: 'relative',
                pb: index === versions.length - 1 ? 0 : 1.5,
                animation: 'graphEnter 380ms cubic-bezier(0.2, 0.75, 0.25, 1) both',
                animationDelay: `${Math.min(index, 8) * 55}ms`,
                '&:not(:last-of-type)::after': {
                  content: '""',
                  position: 'absolute',
                  zIndex: 0,
                  left: 13,
                  top: 24,
                  bottom: -1,
                  width: 2,
                  borderRadius: 2,
                  background: dark ? '#494949' : '#DDE8E6',
                  transformOrigin: 'top',
                  animation: 'traceLine 520ms ease-out both',
                  animationDelay: `${Math.min(index, 8) * 55 + 120}ms`,
                },
              }}
            >
              <Box sx={{ display: 'flex', justifyContent: 'center', pt: 1, position: 'relative', zIndex: 1 }}>
                {isCurrent && (
                  <Box
                    aria-hidden
                    sx={{
                      position: 'absolute',
                      top: 7,
                      width: 20,
                      height: 20,
                      borderRadius: '50%',
                      border: `2px solid ${color}`,
                      animation: 'nodePulse 2.2s ease-out infinite',
                    }}
                  />
                )}
                <FiberManualRecord
                  aria-hidden
                  sx={{
                    fontSize: 16,
                    color,
                    borderRadius: '50%',
                    bgcolor: dark ? '#202020' : '#fff',
                    boxShadow: `0 0 0 3px ${dark ? '#202020' : '#fff'}, 0 0 0 5px ${isCurrent ? color : `${color}66`}`,
                    transition: 'transform 180ms ease, box-shadow 180ms ease',
                    transform: isSelected ? 'scale(1.2)' : 'scale(1)',
                  }}
                />
              </Box>

              <Paper
                variant="outlined"
                sx={{
                  minWidth: 0,
                  borderRadius: 2,
                  overflow: 'hidden',
                  borderColor: isSelected ? 'primary.main' : isCurrent ? (dark ? '#3D6049' : 'rgba(37,129,111,0.3)') : (dark ? '#363636' : 'rgba(40,70,76,0.12)'),
                  bgcolor: dark ? (isSelected ? '#303030' : '#252525') : isSelected ? '#EAF0F6' : '#FFFFFF',
                  color: dark ? '#E8E6E3' : undefined,
                  boxShadow: isSelected ? (dark ? '0 3px 14px rgba(0,0,0,0.25)' : '0 3px 14px rgba(37,109,112,0.12)') : 'none',
                  transition: 'border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease',
                  '&:hover': { transform: 'translateX(2px)', bgcolor: dark ? '#303030' : undefined, boxShadow: dark ? '0 4px 14px rgba(0,0,0,0.3)' : '0 4px 14px rgba(35,65,72,0.09)' },
                }}
              >
                <ButtonBase
                  component="button"
                  onClick={() => onSelect(version.versionId)}
                  aria-pressed={isSelected}
                  aria-label={`Открыть версию ${version.number}${isCurrent ? ', актуальная' : ''}`}
                  data-testid={`history-graph-select-${version.versionId}`}
                  sx={{
                    display: 'block',
                    width: '100%',
                    p: { xs: 1.25, sm: 1.5 },
                    textAlign: 'left',
                    '&:focus-visible': { outlineOffset: -3 },
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
                    <Typography variant="h4" component="span">
                      Версия {version.number}
                    </Typography>
                    <StatusChip status={version.status} dark={dark} />
                    {isCurrent && <Chip size="small" label="Актуальная" color={dark ? 'default' : 'primary'} sx={{ height: 22, fontWeight: 700, ...(dark ? { color: '#A8D4B5', bgcolor: '#26372E' } : {}) }} />}
                  </Box>
                  <Typography variant="body2" color={dark ? undefined : 'text.secondary'} sx={{ overflowWrap: 'anywhere', ...(dark ? { color: '#A6A39F' } : {}) }}>
                    {version.changeNote || 'Без примечания'} · {version.author} · {formatDateTime(version.createdAt)}
                  </Typography>
                </ButtonBase>
              </Paper>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}
