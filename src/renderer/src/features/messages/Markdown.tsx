import { useMemo, useState, type ReactNode } from "react";
import { t as translate } from "../../../../shared/localization/index.ts";
import type { NameOf } from "../../format.tsx";
import { CodeBlock } from "./CodeBlock.tsx";
import { parseMarkdown, type Block, type Inline } from "./markdown.ts";

interface Context { nameOf: NameOf; channelOf: NameOf; me: string | null }

function Spoiler({ children }: { children: ReactNode }) {
  const [shown, setShown] = useState(false);
  if (shown) return <span className="spoiler shown">{children}</span>;
  const show = () => setShown(true);
  return (
    <span className="spoiler" role="button" tabIndex={0} aria-label={translate("messages.spoiler")} title={translate("messages.spoiler")} onClick={show} onKeyDown={(event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); show(); }
    }}><span inert>{children}</span></span>
  );
}

function inline(nodes: Inline[], context: Context): ReactNode[] {
  return nodes.map((node, key) => {
    switch (node.type) {
      case "text": return node.text;
      case "br": return <br key={key} />;
      case "code": return <code key={key}>{node.text}</code>;
      case "strong": return <strong key={key}>{inline(node.children, context)}</strong>;
      case "em": return <em key={key}>{inline(node.children, context)}</em>;
      case "u": return <u key={key}>{inline(node.children, context)}</u>;
      case "s": return <s key={key}>{inline(node.children, context)}</s>;
      case "spoiler": return <Spoiler key={key}>{inline(node.children, context)}</Spoiler>;
      case "link": return <a key={key} href={node.url} title={node.children ? node.url : undefined} target="_blank" rel="noreferrer">{node.children ? inline(node.children, context) : node.url}</a>;
      case "user": return <span key={key} className={`mention${node.id === context.me ? " mention-me" : ""}`}>@{context.nameOf(node.id) ?? translate("common.c4197364c8d5")}</span>;
      case "channel": return <span key={key} className="mention">#{context.channelOf(node.id) ?? translate("common.e113486af161")}</span>;
      case "everyone": return <span key={key} className="mention">{node.text}</span>;
    }
  });
}

function blocks(list: Block[], context: Context): ReactNode[] {
  return list.map((block, key) => {
    switch (block.type) {
      case "text": return <div key={key}>{inline(block.children, context)}</div>;
      // Not a real heading: a message does not change the outline of the page.
      case "heading": return <div key={key} className={`md-heading md-h${block.level}`}>{inline(block.children, context)}</div>;
      case "quote": return <blockquote key={key}>{blocks(block.blocks, context)}</blockquote>;
      case "code": return <CodeBlock key={key} language={block.language} code={block.text} />;
      case "hr": return <hr key={key} />;
      case "list": {
        const items = block.items.map((item, i) => (
          <li key={i} className={item.checked === null ? undefined : "task"}>
            {item.checked !== null && <input type="checkbox" checked={item.checked} readOnly disabled />}
            <div>{blocks(item.blocks, context)}</div>
          </li>
        ));
        return block.start === null ? <ul key={key}>{items}</ul> : <ol key={key} start={block.start}>{items}</ol>;
      }
      case "table": return (
        <div key={key} className="md-table"><table>
          <thead><tr>{block.head.map((cell, i) => <th key={i} style={{ textAlign: block.align[i] ?? undefined }}>{inline(cell, context)}</th>)}</tr></thead>
          <tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((cell, i) => <td key={i} style={{ textAlign: block.align[i] ?? undefined }}>{inline(cell, context)}</td>)}</tr>)}</tbody>
        </table></div>
      );
    }
  });
}

/** Names are looked up on every draw (a profile may have arrived); the text is read once. */
export function Markdown({ content, ...context }: { content: string } & Context) {
  const tree = useMemo(() => parseMarkdown(content), [content]);
  return <div className="md">{blocks(tree, context)}</div>;
}
