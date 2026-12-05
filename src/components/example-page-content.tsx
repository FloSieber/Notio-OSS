import { Check, Square } from "lucide-react";
import type { ExamplePage, PageContentBlock } from "@/features/pages/page-data";
import { PageIcon } from "@/components/page-icon";

type ExamplePageContentProps = {
  page: ExamplePage;
};

function ContentBlock({ block }: { block: PageContentBlock }) {
  switch (block.type) {
    case "paragraph":
      return <p className="document-paragraph">{block.text}</p>;
    case "heading":
      return block.level === 2 ? (
        <h2 className="document-heading">{block.text}</h2>
      ) : (
        <h3 className="document-subheading">{block.text}</h3>
      );
    case "checklist":
      return (
        <ul aria-label="Beispiel-Checkliste" className="example-checklist">
          {block.items.map((item) => (
            <li className="example-checklist-item" key={item.text}>
              <span aria-hidden="true" className="checklist-mark">
                {item.checked ? <Check size={14} strokeWidth={2} /> : <Square size={14} strokeWidth={1.6} />}
              </span>
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
      );
    case "list":
      return (
        <ul className="document-list">
          {block.items.map((item) => <li key={item}>{item}</li>)}
        </ul>
      );
    case "callout":
      return <aside className="example-callout">{block.text}</aside>;
  }
}

export function ExamplePageContent({ page }: ExamplePageContentProps) {
  return (
    <article aria-label={`Vorschau: ${page.title}`} className="document-page">
      <p className="document-preview-label">VORSCHAU · NICHT EDITIERBAR</p>
      <PageIcon className="document-page-icon" name={page.icon} />
      <h1 className="document-title">{page.title}</h1>
      <p className="document-description">{page.description}</p>
      <div className="document-body">
        {page.content.map((block, blockIndex) => <ContentBlock block={block} key={`${block.type}-${blockIndex}`} />)}
      </div>
    </article>
  );
}