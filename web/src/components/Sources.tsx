import { Box, Link, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import type { Citation } from '../api/types';
import { MarkdownContent } from './MarkdownContent';

/** Текст ответа с форматированием Markdown и ссылками на источники. */
export function CitedText({
  text,
  citations,
  onCite,
  idPrefix = '',
}: {
  text: string;
  citations: Citation[];
  onCite: (n: number) => void;
  idPrefix?: string;
}) {
  return <MarkdownContent text={text} citations={citations} onCite={onCite} idPrefix={idPrefix} />;
}

export function SourcesList({
  citations,
  active,
  onToggle,
  idPrefix = '',
  alwaysExpanded,
}: {
  citations: Citation[];
  active: number | null;
  onToggle: (n: number) => void;
  idPrefix?: string;
  alwaysExpanded?: boolean;
}) {
  if (citations.length === 0) return null;
  return (
    <Box component="ol" data-testid={`${idPrefix}sources`} sx={{ listStyle: 'none', p: 0, m: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
      {citations.map((c) => {
        const open = alwaysExpanded || active === c.n;
        return (
          <Box
            component="li"
            key={c.n}
            id={`${idPrefix}source-${c.n}`}
            data-testid={`${idPrefix}source-${c.n}`}
            data-active={active === c.n ? 'true' : 'false'}
            sx={{
              border: '1px solid',
              borderColor: active === c.n ? 'primary.main' : 'divider',
              bgcolor: active === c.n ? 'action.selected' : 'background.paper',
              borderRadius: 1,
              p: 1.25,
              outline: active === c.n ? '2px solid' : 'none',
              outlineColor: 'primary.main',
              outlineOffset: -1,
            }}
          >
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'baseline', flexWrap: 'wrap' }}>
              <Typography component="span" sx={{ fontWeight: 700 }}>
                [{c.n}]
              </Typography>
              <Link component={RouterLink} to={`/documents/${c.documentId}`} data-testid={`${idPrefix}source-link-${c.n}`} sx={{ fontWeight: 600 }}>
                {c.document}
              </Link>
              <Typography component="span" variant="body2" color="text.secondary">
                версия {c.version}
                {c.section ? ` · раздел «${c.section}»` : ''}
              </Typography>
              <Box sx={{ flex: 1 }} />
              {!alwaysExpanded && (
                <Link component="button" type="button" variant="body2" onClick={() => onToggle(c.n)} aria-expanded={open}>
                  {open ? 'Свернуть' : 'Показать фрагмент'}
                </Link>
              )}
            </Box>
            {open && (
              <Typography variant="body2" sx={{ mt: 0.75, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', borderLeft: '3px solid #59636B', pl: 1.25 }}>
                {c.excerpt}
              </Typography>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
