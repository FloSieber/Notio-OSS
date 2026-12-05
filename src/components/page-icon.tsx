import {
  BookOpen,
  CheckSquare,
  FileText,
  Folder,
  House,
  Images,
  Lightbulb,
  Sparkles,
  Table2,
  type LucideIcon,
} from "lucide-react";
import { isPageIconName, type PageIconName } from "@/features/pages/page-data";

const pageIcons: Record<PageIconName, LucideIcon> = {
  home: House,
  folder: Folder,
  sparkles: Sparkles,
  lightbulb: Lightbulb,
  "check-square": CheckSquare,
  book: BookOpen,
  "file-text": FileText,
  images: Images,
  table: Table2,
};

type PageIconProps = {
  name: string;
  className?: string;
};

export function PageIcon({ name, className }: PageIconProps) {
  if (!isPageIconName(name)) return <span aria-hidden="true" className={className}>{name}</span>;
  const Icon = pageIcons[name];
  return <Icon aria-hidden="true" className={className} strokeWidth={1.8} />;
}