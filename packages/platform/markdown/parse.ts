import { Lexer, type Token, type Tokens } from 'marked';

/** The kinds of node the view can draw. Nothing in the text can make another one. */
export type MarkdownNode =
  | { kind: 'text' | 'html' | 'code' | 'code-block'; text: string }
  | { kind: 'paragraph' | 'quote' | 'strong' | 'em' | 'del'; children: MarkdownNode[] }
  | { kind: 'heading'; level: number; children: MarkdownNode[] }
  | { kind: 'list'; ordered: boolean; start: number | null; items: MarkdownItem[] }
  | { kind: 'table'; head: MarkdownCell[]; rows: MarkdownCell[][] }
  /** `href` is null for an address that isn't a web or mail address, or isn't allowed: `address` says where it led. */
  | { kind: 'link'; href: string | null; address: string | null; children: MarkdownNode[] }
  | { kind: 'image'; href: string | null; address: string | null; alt: string }
  | { kind: 'rule' | 'break' };

export interface MarkdownItem {
  /** Whether its box is ticked, or null without a box. */
  done: boolean | null;
  children: MarkdownNode[];
}

export interface MarkdownCell {
  align: 'left' | 'center' | 'right' | null;
  children: MarkdownNode[];
}

export interface MarkdownLimits {
  /** The addresses that may become links. Null: every web and mail address. */
  allowedLinks: readonly string[] | null;
  /** `&copy;` as the character it stands for. */
  entity: (entity: string) => string;
}

/** Deeper than anyone writes. Below it the text stays as it was typed, so nobody can overflow the page's stack. */
const DEEPEST = 16;
const ENTITY = /&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]{1,31});/gi;

/** GitHub's Markdown as nodes. HTML is text like any other, except `<br>` and comments. */
export function parseMarkdown(source: string, limits: MarkdownLimits): MarkdownNode[] {
  let tokens: Token[];
  try {
    tokens = new Lexer({ gfm: true }).lex(source);
  } catch {
    return [{ kind: 'html', text: source }];
  }
  const allowed = limits.allowedLinks && new Set(limits.allowedLinks.map(webAddress));
  const decode = (text: string) => text.replace(ENTITY, limits.entity);

  const link = (address: string) => {
    const href = webAddress(address);
    const open = href !== null && (!allowed || allowed.has(href));
    return { href: open ? href : null, address: address || null };
  };

  const nodes = (list: readonly Token[] | undefined, depth: number, inLink = false) =>
    depth >= DEEPEST
      ? [{ kind: 'text' as const, text: (list ?? []).map((token) => token.raw).join('') }]
      : (list ?? []).flatMap((token) => node(token as Tokens.Generic, depth + 1, inLink));

  const cell = (one: Tokens.TableCell, depth: number): MarkdownCell => ({
    align: one.align,
    children: nodes(one.tokens, depth),
  });

  function node(token: Tokens.Generic, depth: number, inLink: boolean): MarkdownNode[] {
    const children = () => nodes(token.tokens, depth, inLink);
    switch (token.type) {
      case 'text':
        return token.tokens ? children() : [{ kind: 'text', text: decode(token['text']) }];
      case 'escape':
        return [{ kind: 'text', text: token['text'] }];
      case 'codespan':
        return [{ kind: 'code', text: token['text'] }];
      case 'code':
        return [{ kind: 'code-block', text: token['text'] }];
      case 'paragraph':
      case 'strong':
      case 'em':
      case 'del':
        return [{ kind: token.type, children: children() }];
      case 'blockquote':
        return [{ kind: 'quote', children: children() }];
      case 'heading':
        return [{ kind: 'heading', level: token['depth'], children: children() }];
      case 'list':
        return [
          {
            kind: 'list',
            ordered: token['ordered'],
            start: token['start'] > 1 ? token['start'] : null,
            items: (token as Tokens.List).items.map((item) => ({
              done: item.task ? !!item.checked : null,
              children: nodes(item.tokens, depth),
            })),
          },
        ];
      case 'table': {
        const table = token as Tokens.Table;
        return [
          {
            kind: 'table',
            head: table.header.map((one) => cell(one, depth)),
            rows: table.rows.map((row) => row.map((one) => cell(one, depth))),
          },
        ];
      }
      case 'link': {
        const target = link(decode(token['href']));
        // An address on its own already says where it leads.
        const labelled = token.raw.startsWith('[');
        return [
          {
            kind: 'link',
            href: target.href,
            address: labelled ? target.address : null,
            children: nodes(token.tokens, depth, true),
          },
        ];
      }
      case 'image': {
        const target = inLink ? { href: null, address: null } : link(decode(token['href']));
        return [{ kind: 'image', ...target, alt: decode(token['text']) }];
      }
      case 'hr':
        return [{ kind: 'rule' }];
      case 'br':
        return [{ kind: 'break' }];
      case 'html': {
        const text = token['text'].trim();
        if (/^<br\s*\/?>$/i.test(text)) return [{ kind: 'break' }];
        if (/^<!--[\s\S]*-->$/.test(text)) return [];
        return [{ kind: token['block'] ? 'html' : 'text', text: token['text'] }];
      }
      default:
        // The space between blocks, the targets of links, and an item's box, which the item has.
        return [];
    }
  }

  return nodes(tokens, 0);
}

/** Stands for this site, wherever it is, while the browser reads an address. */
const HERE = 'https://here.invalid';

/** The address as the browser reads it, or null when it isn't one of the web, of mail or of this site. */
function webAddress(address: string): string | null {
  try {
    if (address.startsWith('/')) {
      const url = new URL(address, HERE);
      const path = url.href.slice(HERE.length);
      // `/..//evil.example` stays on this origin here, and its path would name another site.
      return url.origin === HERE && !path.startsWith('//') ? path : null;
    }
    const url = new URL(address);
    return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
