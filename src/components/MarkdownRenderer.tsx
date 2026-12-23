import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="my-3.5 rounded-xl overflow-hidden border border-[#2A2F3A] bg-[#0B0D12]">
      <div className="flex items-center justify-between px-3.5 py-2 bg-[#14171F] border-b border-[#262B36]">
        <span className="text-xs font-mono font-medium text-slate-300 lowercase">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span className="text-emerald-400">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy code</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-[13.5px] font-mono leading-relaxed text-slate-100 thin-scrollbar">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function isSafeHref(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const k = `${keyPrefix}-${idx++}`;

    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={k}
          className="px-1.5 py-0.5 rounded bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-[0.88em] font-mono text-[var(--ink-strong)]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={k} className="font-semibold text-[var(--ink-strong)]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={k} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeHref(linkMatch[2])) {
        nodes.push(
          <a
            key={k}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--accent)] underline underline-offset-2 hover:opacity-85"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = ({ content }) => {
  // Split closed fenced code blocks and handle an unclosed trailing code fence cleanly during SSE streaming
  const rawParts = content.split(/(```[\s\S]*?```)/g);
  const parts: string[] = [];
  for (const segment of rawParts) {
    if (segment.startsWith('```') && segment.endsWith('```') && segment.length >= 6) {
      parts.push(segment);
      continue;
    }
    const openIdx = segment.indexOf('```');
    if (openIdx >= 0) {
      if (openIdx > 0) parts.push(segment.slice(0, openIdx));
      parts.push(segment.slice(openIdx));
    } else if (segment) {
      parts.push(segment);
    }
  }

  return (
    <div className="space-y-3 text-[15.5px] leading-[1.72] text-[var(--ink-primary)] break-words">
      {parts.map((part, pIdx) => {
        if (part.startsWith('```')) {
          const endFence = part.endsWith('```') ? part.slice(3, -3) : part.slice(3);
          const firstNewline = endFence.indexOf('\n');
          const lang = firstNewline >= 0 ? endFence.slice(0, firstNewline).trim() : '';
          const code = firstNewline >= 0 ? endFence.slice(firstNewline + 1).replace(/\n$/, '') : endFence;
          return <CodeBlock key={`code-${pIdx}`} language={lang} code={code} />;
        }

        const lines = part.split('\n');
        const elements: React.ReactNode[] = [];
        let listItems: string[] = [];
        let listType: 'ul' | 'ol' | null = null;
        let tableLines: string[] = [];

        const flushList = (key: string) => {
          if (listItems.length === 0 || !listType) return;
          const Tag = listType;
          elements.push(
            <Tag
              key={key}
              className={`${listType === 'ol' ? 'list-decimal' : 'list-disc'} pl-5 space-y-1.5 my-2`}
            >
              {listItems.map((item, i) => (
                <li key={`${key}-${i}`} className="pl-0.5">
                  {renderInline(item, `${key}-li-${i}`)}
                </li>
              ))}
            </Tag>
          );
          listItems = [];
          listType = null;
        };

        const flushTable = (key: string) => {
          if (tableLines.length < 2) {
            tableLines.forEach((tl, ti) => {
              elements.push(<p key={`${key}-p-${ti}`}>{renderInline(tl, `${key}-tp-${ti}`)}</p>);
            });
            tableLines = [];
            return;
          }
          const parseRow = (row: string) =>
            row
              .trim()
              .replace(/^\|/, '')
              .replace(/\|$/, '')
              .split('|')
              .map((cell) => cell.trim());

          const header = parseRow(tableLines[0]);
          const bodyStart = /^[\s|:-]+$/.test(tableLines[1]) ? 2 : 1;
          const rows = tableLines.slice(bodyStart).map(parseRow);

          elements.push(
            <div key={key} className="my-3 overflow-x-auto rounded-xl border border-[var(--border-subtle)] thin-scrollbar">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-[var(--surface-elevated)]">
                  <tr>
                    {header.map((h, hi) => (
                      <th key={hi} className="px-3.5 py-2.5 font-semibold text-[var(--ink-strong)] border-b border-[var(--border-subtle)] whitespace-nowrap">
                        {renderInline(h, `${key}-th-${hi}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {rows.map((r, ri) => (
                    <tr key={ri}>
                      {r.map((cell, ci) => (
                        <td key={ci} className="px-3.5 py-2.5 text-[var(--ink-primary)]">
                          {renderInline(cell, `${key}-td-${ri}-${ci}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
          tableLines = [];
        };

        lines.forEach((rawLine, lIdx) => {
          const line = rawLine.trimEnd();
          const trimmed = line.trim();
          const lk = `b-${pIdx}-${lIdx}`;

          if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
            flushList(`${lk}-fl`);
            tableLines.push(trimmed);
            return;
          } else if (tableLines.length > 0) {
            flushTable(`${lk}-ft`);
          }

          if (!trimmed) {
            flushList(`${lk}-fl`);
            return;
          }

          const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
          if (headingMatch) {
            flushList(`${lk}-fl`);
            const level = headingMatch[1].length;
            const text = headingMatch[2];
            const cls =
              level === 1
                ? 'text-xl font-bold text-[var(--ink-strong)] pt-2'
                : level === 2
                  ? 'text-lg font-semibold text-[var(--ink-strong)] pt-2'
                  : 'text-base font-semibold text-[var(--ink-strong)] pt-1.5';
            elements.push(<div key={lk} className={cls}>{renderInline(text, lk)}</div>);
            return;
          }

          if (trimmed.startsWith('> ')) {
            flushList(`${lk}-fl`);
            elements.push(
              <blockquote
                key={lk}
                className="border-l-2 border-[var(--border-strong)] pl-4 py-1 text-[var(--ink-secondary)]"
              >
                {renderInline(trimmed.slice(2), lk)}
              </blockquote>
            );
            return;
          }

          const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
          if (ulMatch) {
            if (listType && listType !== 'ul') flushList(`${lk}-fl`);
            listType = 'ul';
            listItems.push(ulMatch[1]);
            return;
          }

          const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
          if (olMatch) {
            if (listType && listType !== 'ol') flushList(`${lk}-fl`);
            listType = 'ol';
            listItems.push(olMatch[1]);
            return;
          }

          flushList(`${lk}-fl`);
          elements.push(<p key={lk}>{renderInline(line, lk)}</p>);
        });

        flushList(`end-l-${pIdx}`);
        if (tableLines.length > 0) flushTable(`end-t-${pIdx}`);

        return <React.Fragment key={`part-${pIdx}`}>{elements}</React.Fragment>;
      })}
    </div>
  );
};
