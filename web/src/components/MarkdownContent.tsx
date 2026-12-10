import { Box, Link as MuiLink, Typography } from '@mui/material';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { visit } from 'unist-util-visit';
import type { Root, PhrasingContent } from 'mdast';
import type { Plugin } from 'unified';
import type { Citation } from '../api/types';

function citationPlugin(citations: Citation[]): Plugin<[], Root> {
  const known = new Set(citations.map((citation) => citation.n));
  return () => (tree) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index === undefined || parent.type === 'link' || parent.type === 'linkReference') return;
      const parts: PhrasingContent[] = [];
      const pattern = /\[(\d{1,3})\]/g;
      let last = 0;
      let match: RegExpExecArray | null;

      while ((match = pattern.exec(node.value)) !== null) {
        const number = Number(match[1]);
        if (!known.has(number)) continue;
        if (match.index > last) parts.push({ type: 'text', value: node.value.slice(last, match.index) });
        parts.push({ type: 'link', url: `#citation-${number}`, children: [{ type: 'text', value: match[0] }] });
        last = match.index + match[0].length;
      }

      if (parts.length === 0) return;
      if (last < node.value.length) parts.push({ type: 'text', value: node.value.slice(last) });
      parent.children.splice(index, 1, ...parts);
      return index + parts.length;
    });
  };
}

const markdownComponents: Components = {
  h1: ({ children }) => <Typography variant="h1" component="h1" sx={{ mt: 2, mb: 1 }}>{children}</Typography>,
  h2: ({ children }) => <Typography variant="h2" component="h2" sx={{ mt: 2, mb: 1 }}>{children}</Typography>,
  h3: ({ children }) => <Typography variant="h3" component="h3" sx={{ mt: 1.75, mb: 0.75 }}>{children}</Typography>,
  h4: ({ children }) => <Typography variant="h4" component="h4" sx={{ mt: 1.5, mb: 0.75 }}>{children}</Typography>,
  h5: ({ children }) => <Typography variant="h5" component="h5" sx={{ mt: 1.5, mb: 0.75 }}>{children}</Typography>,
  h6: ({ children }) => <Typography variant="h6" component="h6" sx={{ mt: 1.5, mb: 0.75 }}>{children}</Typography>,
  p: ({ children }) => <Typography component="p" sx={{ my: 1, lineHeight: 1.7, overflowWrap: 'anywhere' }}>{children}</Typography>,
  ul: ({ children }) => <Box component="ul" sx={{ mt: 0.5, mb: 1.5, pl: 3, '& li': { pl: 0.5, my: 0.35 } }}>{children}</Box>,
  ol: ({ children }) => <Box component="ol" sx={{ mt: 0.5, mb: 1.5, pl: 3, '& li': { pl: 0.5, my: 0.35 } }}>{children}</Box>,
  blockquote: ({ children }) => (
    <Box component="blockquote" sx={{ my: 1.5, mx: 0, pl: 2, borderLeft: '3px solid', borderColor: 'primary.light', color: 'text.secondary' }}>
      {children}
    </Box>
  ),
  hr: () => <Box component="hr" sx={{ my: 2, border: 0, borderTop: '1px solid', borderColor: 'divider' }} />,
  code: ({ children }) => (
    <Box component="code" sx={{ px: 0.5, py: 0.15, borderRadius: 0.5, bgcolor: '#EEF2F6', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: '0.9em' }}>
      {children}
    </Box>
  ),
  pre: ({ children }) => (
    <Box component="pre" sx={{ my: 1.5, p: 1.5, overflowX: 'auto', borderRadius: 1, bgcolor: '#1B2430', color: '#F3F5F8', '& code': { p: 0, bgcolor: 'transparent', color: 'inherit', fontSize: '0.9em' } }}>
      {children}
    </Box>
  ),
  table: ({ children }) => (
    <Box sx={{ my: 1.5, overflowX: 'auto' }}>
      <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse', '& th, & td': { p: 1, border: '1px solid', borderColor: 'divider', textAlign: 'left' }, '& th': { bgcolor: '#EEF2F6', fontWeight: 600 } }}>
        {children}
      </Box>
    </Box>
  ),
};

const darkMarkdownComponents: Components = {
  ...markdownComponents,
  code: ({ children }) => (
    <Box component="code" sx={{ px: 0.5, py: 0.15, borderRadius: 0.5, bgcolor: '#303030', color: '#E8E6E3', fontFamily: 'ui-monospace, Menlo, Consolas, monospace', fontSize: '0.9em' }}>
      {children}
    </Box>
  ),
  pre: ({ children }) => (
    <Box component="pre" sx={{ my: 1.5, p: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', borderRadius: 1, bgcolor: '#232323', color: '#E8E6E3', border: '1px solid #363636', '& code': { p: 0, bgcolor: 'transparent', color: 'inherit', fontSize: '0.9em' } }}>
      {children}
    </Box>
  ),
  blockquote: ({ children }) => (
    <Box component="blockquote" sx={{ my: 1.5, mx: 0, pl: 2, borderLeft: '3px solid #705446', color: '#B8B4AF' }}>
      {children}
    </Box>
  ),
  hr: () => <Box component="hr" sx={{ my: 2, border: 0, borderTop: '1px solid #3B3B3B' }} />,
  table: ({ children }) => (
    <Box sx={{ my: 1.5 }}>
      <Box component="table" sx={{ width: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', overflowWrap: 'anywhere', '& th, & td': { p: 1, border: '1px solid #444444', textAlign: 'left', overflowWrap: 'anywhere' }, '& th': { bgcolor: '#292929', color: '#E8E6E3', fontWeight: 600 } }}>
        {children}
      </Box>
    </Box>
  ),
};

export function MarkdownContent({
  text,
  citations = [],
  onCite,
  idPrefix = '',
  testId,
  maxHeight,
  dark = true,
}: {
  text: string;
  citations?: Citation[];
  onCite?: (n: number) => void;
  idPrefix?: string;
  testId?: string;
  maxHeight?: number | string;
  dark?: boolean;
}) {
  const seenCitations = new Map<number, number>();
  const components: Components = {
    ...(dark ? darkMarkdownComponents : markdownComponents),
    a: ({ href, children }) => {
      const citation = /^#citation-(\d+)$/.exec(href ?? '');
      if (citation && onCite) {
        const number = Number(citation[1]);
        const count = (seenCitations.get(number) ?? 0) + 1;
        seenCitations.set(number, count);
        return (
          <MuiLink
            component="button"
            type="button"
            underline="always"
            onClick={() => onCite(number)}
            data-testid={`${idPrefix}citation-${number}${count > 1 ? `-${count}` : ''}`}
            aria-label={`Источник ${number}`}
            sx={{ verticalAlign: 'baseline', fontWeight: 600, mx: '1px', fontSize: 'inherit', ...(dark ? { color: '#8AB4F8' } : {}) }}
          >
            {children}
          </MuiLink>
        );
      }
      return (
        <MuiLink
          href={href}
          target={/^https?:\/\//i.test(href ?? '') ? '_blank' : undefined}
          rel={/^https?:\/\//i.test(href ?? '') ? 'noreferrer' : undefined}
          sx={dark ? { color: '#8AB4F8' } : undefined}
        >
          {children}
        </MuiLink>
      );
    },
  };

  return (
    <Box
      data-testid={testId}
      sx={{
        color: dark ? '#E8E6E3' : undefined,
        lineHeight: 1.7,
        overflowWrap: 'anywhere',
        maxHeight,
        overflow: maxHeight ? 'auto' : undefined,
        '& > :first-of-type': { mt: 0 },
        '& > :last-child': { mb: 0 },
      }}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm, ...(citations.length ? [citationPlugin(citations)] : [])]} components={components}>
        {text}
      </ReactMarkdown>
    </Box>
  );
}
