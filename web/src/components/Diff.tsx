import { Box, Chip, Typography } from '@mui/material';
import type { SectionChange } from '../api/types';
import { MONO_STACK } from '../theme';
import { visuallyHidden } from './common';

const CHANGE_LABEL: Record<SectionChange['change'], string> = {
  ADDED: 'Раздел добавлен',
  REMOVED: 'Раздел удалён',
  CHANGED: 'Раздел изменён',
};

const CHANGE_STYLE: Record<SectionChange['change'], { bg: string; fg: string; border: string }> = {
  ADDED: { bg: '#26372E', fg: '#A8D4B5', border: '#3D6049' },
  REMOVED: { bg: '#3A2928', fg: '#E8A6A0', border: '#69403D' },
  CHANGED: { bg: '#26384B', fg: '#B6D0F4', border: '#3D536A' },
};

export const ADDED_STYLE = { bg: '#26372E', fg: '#A8D4B5', border: '#3D6049' };
export const REMOVED_STYLE = { bg: '#3A2928', fg: '#E8A6A0', border: '#69403D' };

export function splitLines(s: string | null | undefined): string[] {
  if (!s) return [];
  return s.split('\n').filter((l) => l.trim() !== '');
}

/** Строки добавленного/удалённого: цвет + знак «+»/«−» + скрытая подпись для скринридера. */
export function DiffLines({ lines, kind, testId }: { lines: string[]; kind: 'add' | 'del'; testId?: string }) {
  const st = kind === 'add' ? ADDED_STYLE : REMOVED_STYLE;
  const sign = kind === 'add' ? '+' : '−';
  const sr = kind === 'add' ? 'Добавлено: ' : 'Удалено: ';
  if (lines.length === 0) return null;
  return (
    <Box data-testid={testId} sx={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
      {lines.map((l, i) => (
        <Box
          key={i}
          data-testid={kind === 'add' ? 'diff-added-line' : 'diff-removed-line'}
          sx={{
            display: 'flex',
            gap: 1,
            bgcolor: st.bg,
            color: st.fg,
            borderLeft: `3px solid ${st.border}`,
            px: 1,
            py: 0.5,
            fontFamily: MONO_STACK,
            fontSize: 13,
            lineHeight: 1.5,
            textDecoration: kind === 'del' ? 'line-through' : 'none',
            textDecorationThickness: '1px',
          }}
        >
          <Box component="span" aria-hidden sx={{ fontWeight: 700, width: 12, flexShrink: 0, textDecoration: 'none' }}>
            {sign}
          </Box>
          <Box component="span" sx={visuallyHidden}>
            {sr}
          </Box>
          <Box component="span" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
            {l}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

export function ChangeChip({ change }: { change: SectionChange['change'] }) {
  const s = CHANGE_STYLE[change];
  return (
    <Chip
      size="small"
      label={CHANGE_LABEL[change]}
      sx={{ bgcolor: s.bg, color: s.fg, border: `1px solid ${s.border}`, height: 22 }}
    />
  );
}

/** Список изменений по разделам (вертикально): после сохранения версии. */
export function SectionChangesList({ changes }: { changes: SectionChange[] }) {
  if (changes.length === 0) {
    return <Typography color="text.secondary">Изменений по разделам нет.</Typography>;
  }
  return (
    <Box component="ul" data-testid="changes-list" sx={{ listStyle: 'none', m: 0, p: 0, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      {changes.map((c, i) => (
        <Box component="li" key={i} data-testid={`change-${i}`} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.75, borderBottom: '1px solid', borderColor: 'divider', bgcolor: '#2A2A2A' }}>
            <Typography variant="h6" component="h4" sx={{ flex: 1 }}>
              {c.section || '(без заголовка)'}
            </Typography>
            <ChangeChip change={c.change} />
          </Box>
          <Box sx={{ p: 1, display: 'flex', flexDirection: 'column', gap: '2px' }}>
            <DiffLines lines={splitLines(c.before)} kind="del" />
            <DiffLines lines={splitLines(c.after)} kind="add" />
          </Box>
        </Box>
      ))}
    </Box>
  );
}
