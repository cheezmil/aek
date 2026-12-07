/**
 * File-tree component — ported from shadcnspace's `file-tree-viewer/file-tree.tsx`
 * (MIT) and adapted to the aek-web host conventions:
 *  - collapsible from the host's `./ui/collapsible.tsx` (radix-ui based)
 *  - icons from `lucide-react` (already a host dependency)
 *  - semantic surface tokens (`bg-surface-hover`) instead of shadcnspace's
 *    `bg-sidebar-accent`
 *  - no site-specific `useBlockContext` / `removeBlockPrefixFromPath`
 *
 * @module @cheezmil/aek-web/src/components/file-tree
 */
import * as React from 'react'
import { cn } from 'cn'
import { ChevronRight, File, Folder } from 'lucide-react'
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from './ui/collapsible'

export interface FileTreeNode {
  /** Display name (basename). */
  name: string
  /** Discriminator: `file` is a leaf; anything else (usually `folder`) is a
   *  branch with `children`. */
  type: string
  /** Child nodes for branch (folder) entries. */
  children?: FileTreeNode[]
  /** Optional path hint, used for `data-file-path` attributes so the
   *  consuming sidebar can key active-state and navigation on it. */
  path?: string
}

export interface FileTreeProps {
  /** Root-level tree nodes. */
  files: FileTreeNode[]
  /** Currently active (selected) file path, if any. */
  activeFile?: string
  /** Called when a file (leaf) row is clicked. */
  onSelect?: (path: string) => void
  className?: string
}

/**
 * Recursive tree item. A *file* renders a flat button; a *folder* renders a
 * collapsible group whose content recursively maps over its `children`.
 *
 * @param node - the tree node to render.
 * @param index - 0-based position among siblings (drives indentation).
 * @param activeFile - the currently selected file path.
 * @param onSelect - click handler for file rows.
 */
function TreeItem({
  node,
  index,
  activeFile,
  onSelect,
}: {
  node: FileTreeNode
  index: number
  activeFile?: string
  onSelect?: (path: string) => void
}) {
  if (node.type === 'file') {
    const pad = `calc(${(index + 1) * 0.8 + 1.5}rem)`
    const isActive = activeFile != null && node.path != null && node.path === activeFile
    return (
      <button
        type="button"
        data-file-path={node.path}
        className={cn(
          'flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-sm',
          'transition-colors hover:bg-surface-hover',
          isActive ? 'bg-surface-hover font-medium' : 'text-foreground',
        )}
        style={{ paddingLeft: pad }}
        onClick={() => {
          if (node.path && onSelect) onSelect(node.path)
        }}
      >
        <File className="size-4 shrink-0 text-muted-foreground" />
        <span className="truncate">{node.name}</span>
      </button>
    )
  }

  // folder / branch
  const pad = `calc(${(index + 1) * 0.8}rem)`
  return (
    <Collapsible defaultOpen>
      <CollapsibleTrigger className="group/folder w-full">
        <span
          className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium transition-colors hover:bg-surface-hover"
          style={{ paddingLeft: pad }}
        >
          <ChevronRight className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/folder:rotate-90" />
          <Folder className="size-4 shrink-0 fill-current text-muted-foreground" />
          <span className="truncate">{node.name}</span>
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent className="pl-4 -ml-4">
        {node.children?.map((child, i) => (
          <TreeItem
            key={child.path ?? child.name}
            node={child}
            index={i}
            activeFile={activeFile}
            onSelect={onSelect}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * A scrollable file-tree widget. The tree is fully client-side and
 * uncontrolled; the consumer owns the `files` array and active-selection
 * state.
 */
function FileTree({ files, activeFile, onSelect, className }: FileTreeProps) {
  return (
    <div className={cn('h-full w-full overflow-y-auto', className)}>
      {files.map((node, i) => (
        <TreeItem
          key={node.path ?? node.name}
          node={node}
          index={i}
          activeFile={activeFile}
          onSelect={onSelect}
        />
      ))}
    </div>
  )
}

export { FileTree }
