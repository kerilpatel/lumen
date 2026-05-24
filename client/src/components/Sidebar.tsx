import { useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { Document, Folder, SearchResult } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ChevronRight,
  Folder as FolderIcon,
  FolderOpen,
  FilePlus,
  FolderPlus,
  FileText,
  MoreHorizontal,
  Search,
  Trash2,
  Edit3,
  X,
  FolderInput,
  Home,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
  DropdownMenuPortal,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

interface SidebarProps {
  activeDocId: string | null;
  onSelectDoc: (id: string) => void;
}

interface FolderNode extends Folder {
  children: FolderNode[];
  docs: Document[];
}

function buildTree(folders: Folder[], docs: Document[]): { roots: FolderNode[]; orphans: Document[] } {
  const byId = new Map<string, FolderNode>();
  folders.forEach((f) => byId.set(f.id, { ...f, children: [], docs: [] }));
  const roots: FolderNode[] = [];
  byId.forEach((node) => {
    if (node.parentId && byId.has(node.parentId)) {
      byId.get(node.parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  });
  const orphans: Document[] = [];
  docs.forEach((d) => {
    if (d.folderId && byId.has(d.folderId)) byId.get(d.folderId)!.docs.push(d);
    else orphans.push(d);
  });
  const sortNode = (n: FolderNode) => {
    n.children.sort((a, b) => a.name.localeCompare(b.name));
    n.docs.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
    n.children.forEach(sortNode);
  };
  roots.sort((a, b) => a.name.localeCompare(b.name));
  roots.forEach(sortNode);
  orphans.sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt));
  return { roots, orphans };
}

// Flatten the folder tree into a list of options with " / " separators.
function flattenFolders(folders: Folder[]): { id: string; path: string }[] {
  const byId = new Map<string, Folder>();
  folders.forEach((f) => byId.set(f.id, f));
  const out: { id: string; path: string }[] = [];
  const pathFor = (id: string): string => {
    const f = byId.get(id);
    if (!f) return "";
    if (!f.parentId || !byId.has(f.parentId)) return f.name;
    return `${pathFor(f.parentId)} / ${f.name}`;
  };
  folders.forEach((f) => out.push({ id: f.id, path: pathFor(f.id) }));
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

// Compute the set of descendant folder ids (inclusive of self) for a given folder.
function descendantSet(folders: Folder[], rootId: string): Set<string> {
  const childMap = new Map<string, string[]>();
  folders.forEach((f) => {
    if (f.parentId) {
      const arr = childMap.get(f.parentId) ?? [];
      arr.push(f.id);
      childMap.set(f.parentId, arr);
    }
  });
  const out = new Set<string>([rootId]);
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    const kids = childMap.get(id) ?? [];
    for (const k of kids) {
      if (!out.has(k)) {
        out.add(k);
        stack.push(k);
      }
    }
  }
  return out;
}

export function Sidebar({ activeDocId, onSelectDoc }: SidebarProps) {
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [renaming, setRenaming] = useState<{ type: "folder" | "doc"; id: string; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ type: "folder" | "doc"; id: string; name: string } | null>(null);
  const [creatingFolder, setCreatingFolder] = useState<{ parentId: string | null; name: string } | null>(null);

  const foldersQ = useQuery<Folder[]>({ queryKey: ["/api/folders"] });
  const docsQ = useQuery<Document[]>({ queryKey: ["/api/documents"] });
  const searchQ = useQuery<SearchResult[]>({
    queryKey: ["/api/documents", { q: search }],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/documents?q=${encodeURIComponent(search)}`);
      return res.json();
    },
    enabled: search.trim().length > 0,
  });

  const createFolder = useMutation({
    mutationFn: async (vars: { name: string; parentId: string | null }) => {
      const res = await apiRequest("POST", "/api/folders", vars);
      return res.json();
    },
    onSuccess: (newFolder: Folder) => {
      queryClient.invalidateQueries({ queryKey: ["/api/folders"] });
      // Auto-expand the new folder and (if nested) its parent.
      setExpanded((e) => ({
        ...e,
        [newFolder.id]: true,
        ...(newFolder.parentId ? { [newFolder.parentId]: true } : {}),
      }));
    },
  });

  const createDoc = useMutation({
    mutationFn: async (vars: { folderId: string | null; title: string }) => {
      const res = await apiRequest("POST", "/api/documents", { ...vars, content: "" });
      return res.json();
    },
    onSuccess: (doc: Document) => {
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      // Auto-expand the containing folder so the new doc is visible.
      if (doc.folderId) {
        setExpanded((e) => ({ ...e, [doc.folderId as string]: true }));
      }
      onSelectDoc(doc.id);
    },
  });

  const renameFolder = useMutation({
    mutationFn: async (vars: { id: string; name: string }) => {
      const res = await apiRequest("PATCH", `/api/folders/${vars.id}`, { name: vars.name });
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/folders"] }),
  });

  const renameDoc = useMutation({
    mutationFn: async (vars: { id: string; title: string }) => {
      const res = await apiRequest("PATCH", `/api/documents/${vars.id}`, { title: vars.title });
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/documents"] }),
  });

  const moveDoc = useMutation({
    mutationFn: async (vars: { id: string; folderId: string | null }) => {
      const res = await apiRequest("PATCH", `/api/documents/${vars.id}`, { folderId: vars.folderId });
      return res.json();
    },
    onSuccess: (doc: Document) => {
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
      if (doc.folderId) {
        setExpanded((e) => ({ ...e, [doc.folderId as string]: true }));
      }
    },
  });

  const moveFolder = useMutation({
    mutationFn: async (vars: { id: string; parentId: string | null }) => {
      const res = await apiRequest("PATCH", `/api/folders/${vars.id}`, { parentId: vars.parentId });
      return res.json();
    },
    onSuccess: (folder: Folder) => {
      queryClient.invalidateQueries({ queryKey: ["/api/folders"] });
      if (folder.parentId) {
        setExpanded((e) => ({ ...e, [folder.parentId as string]: true }));
      }
    },
  });

  const deleteFolder = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/folders/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/folders"] });
      queryClient.invalidateQueries({ queryKey: ["/api/documents"] });
    },
  });

  const deleteDoc = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/documents/${id}`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/documents"] }),
  });

  const tree = useMemo(() => buildTree(foldersQ.data ?? [], docsQ.data ?? []), [foldersQ.data, docsQ.data]);
  const flatFolders = useMemo(() => flattenFolders(foldersQ.data ?? []), [foldersQ.data]);
  const isLoading = foldersQ.isLoading || docsQ.isLoading;

  const openNewFolderDialog = (parentId: string | null) => {
    // Auto-expand the parent so the new folder is visible once created.
    if (parentId) setExpanded((e) => ({ ...e, [parentId]: true }));
    setCreatingFolder({ parentId, name: "" });
  };

  const submitNewFolder = () => {
    if (!creatingFolder) return;
    const name = creatingFolder.name.trim() || "Untitled folder";
    createFolder.mutate({ name, parentId: creatingFolder.parentId });
    setCreatingFolder(null);
  };

  const handleCreateDoc = (folderId: string | null) => {
    if (folderId) setExpanded((e) => ({ ...e, [folderId]: true }));
    createDoc.mutate({ folderId, title: "Untitled" });
  };

  const renderDocMoveSubmenu = (doc: Document) => (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger data-testid={`menu-move-doc-${doc.id}`}>
        <FolderInput className="h-3.5 w-3.5 mr-2" /> Move to
      </DropdownMenuSubTrigger>
      <DropdownMenuPortal>
        <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
          <DropdownMenuItem
            onClick={(e) => {
              e.stopPropagation();
              moveDoc.mutate({ id: doc.id, folderId: null });
            }}
            data-testid={`menu-move-doc-target-root-${doc.id}`}
            disabled={doc.folderId === null}
          >
            <Home className="h-3.5 w-3.5 mr-2" /> Move to root
          </DropdownMenuItem>
          {flatFolders.length > 0 && <DropdownMenuSeparator />}
          {flatFolders.map((f) => (
            <DropdownMenuItem
              key={f.id}
              onClick={(e) => {
                e.stopPropagation();
                moveDoc.mutate({ id: doc.id, folderId: f.id });
              }}
              disabled={doc.folderId === f.id}
              data-testid={`menu-move-doc-target-${f.id}-${doc.id}`}
            >
              <FolderIcon className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
              <span className="truncate">{f.path}</span>
            </DropdownMenuItem>
          ))}
          {flatFolders.length === 0 && (
            <div className="px-2 py-1.5 text-[11px] text-muted-foreground italic">
              No folders yet
            </div>
          )}
        </DropdownMenuSubContent>
      </DropdownMenuPortal>
    </DropdownMenuSub>
  );

  const renderFolderMoveSubmenu = (folder: FolderNode) => {
    const blocked = descendantSet(foldersQ.data ?? [], folder.id);
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger data-testid={`menu-move-folder-${folder.id}`}>
          <FolderInput className="h-3.5 w-3.5 mr-2" /> Move to
        </DropdownMenuSubTrigger>
        <DropdownMenuPortal>
          <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
            <DropdownMenuItem
              onClick={(e) => {
                e.stopPropagation();
                moveFolder.mutate({ id: folder.id, parentId: null });
              }}
              disabled={folder.parentId === null}
              data-testid={`menu-move-folder-target-root-${folder.id}`}
            >
              <Home className="h-3.5 w-3.5 mr-2" /> Move to root
            </DropdownMenuItem>
            {flatFolders.filter((f) => !blocked.has(f.id)).length > 0 && (
              <DropdownMenuSeparator />
            )}
            {flatFolders
              .filter((f) => !blocked.has(f.id))
              .map((f) => (
                <DropdownMenuItem
                  key={f.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    moveFolder.mutate({ id: folder.id, parentId: f.id });
                  }}
                  disabled={folder.parentId === f.id}
                  data-testid={`menu-move-folder-target-${f.id}-${folder.id}`}
                >
                  <FolderIcon className="h-3.5 w-3.5 mr-2 text-muted-foreground" />
                  <span className="truncate">{f.path}</span>
                </DropdownMenuItem>
              ))}
            {flatFolders.filter((f) => !blocked.has(f.id)).length === 0 && (
              <div className="px-2 py-1.5 text-[11px] text-muted-foreground italic">
                No valid destinations
              </div>
            )}
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
    );
  };

  const renderDoc = (doc: Document, depth: number) => (
    <div
      key={doc.id}
      className={`group flex items-center gap-1.5 rounded-md py-1 px-1.5 cursor-pointer hover-elevate ${
        activeDocId === doc.id ? "bg-sidebar-accent text-sidebar-accent-foreground" : ""
      }`}
      style={{ paddingLeft: `${depth * 14 + 6}px` }}
      onClick={() => onSelectDoc(doc.id)}
      data-testid={`item-doc-${doc.id}`}
    >
      <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="text-sm truncate flex-1" data-testid={`text-doc-title-${doc.id}`}>
        {doc.title || "Untitled"}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            onClick={(e) => e.stopPropagation()}
            className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded hover-elevate"
            data-testid={`button-doc-menu-${doc.id}`}
            aria-label="Document actions"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem
            onClick={(e) => { e.stopPropagation(); setRenaming({ type: "doc", id: doc.id, name: doc.title }); }}
            data-testid={`menu-rename-doc-${doc.id}`}
          >
            <Edit3 className="h-3.5 w-3.5 mr-2" /> Rename
          </DropdownMenuItem>
          {renderDocMoveSubmenu(doc)}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={(e) => { e.stopPropagation(); setConfirmDelete({ type: "doc", id: doc.id, name: doc.title }); }}
            className="text-destructive"
            data-testid={`menu-delete-doc-${doc.id}`}
          >
            <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );

  const renderFolder = (node: FolderNode, depth: number) => {
    const isOpen = expanded[node.id] ?? true;
    return (
      <div key={node.id}>
        <div
          className="group flex items-center gap-1 rounded-md py-1 px-1.5 cursor-pointer hover-elevate"
          style={{ paddingLeft: `${depth * 14 + 2}px` }}
          onClick={() => setExpanded((e) => ({ ...e, [node.id]: !isOpen }))}
          data-testid={`item-folder-${node.id}`}
        >
          <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`} />
          {isOpen ? <FolderOpen className="h-3.5 w-3.5 shrink-0 text-primary" /> : <FolderIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
          <span className="text-sm font-medium truncate flex-1" data-testid={`text-folder-name-${node.id}`}>{node.name}</span>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                onClick={(e) => e.stopPropagation()}
                className="opacity-0 group-hover:opacity-100 transition-opacity p-0.5 rounded hover-elevate"
                data-testid={`button-folder-menu-${node.id}`}
                aria-label="Folder actions"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onClick={(e) => { e.stopPropagation(); handleCreateDoc(node.id); }}
                data-testid={`menu-new-doc-${node.id}`}
              >
                <FilePlus className="h-3.5 w-3.5 mr-2" /> New document
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={(e) => { e.stopPropagation(); openNewFolderDialog(node.id); }}
                data-testid={`menu-new-subfolder-${node.id}`}
              >
                <FolderPlus className="h-3.5 w-3.5 mr-2" /> New subfolder
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={(e) => { e.stopPropagation(); setRenaming({ type: "folder", id: node.id, name: node.name }); }}
                data-testid={`menu-rename-folder-${node.id}`}
              >
                <Edit3 className="h-3.5 w-3.5 mr-2" /> Rename
              </DropdownMenuItem>
              {renderFolderMoveSubmenu(node)}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onClick={(e) => { e.stopPropagation(); setConfirmDelete({ type: "folder", id: node.id, name: node.name }); }}
                className="text-destructive"
                data-testid={`menu-delete-folder-${node.id}`}
              >
                <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {isOpen && (
          <div>
            {node.children.map((c) => renderFolder(c, depth + 1))}
            {node.docs.map((d) => renderDoc(d, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full bg-sidebar text-sidebar-foreground">
      {/* Search */}
      <div className="px-3 pt-3 pb-2">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search documents…"
            className="pl-8 pr-7 h-8 text-sm bg-background/60"
            data-testid="input-search-docs"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              data-testid="button-clear-search"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Quick actions */}
      <div className="px-3 pb-2 flex gap-1.5">
        <Button
          variant="secondary"
          size="sm"
          className="h-7 flex-1 text-xs gap-1"
          onClick={() => handleCreateDoc(null)}
          data-testid="button-create-doc"
        >
          <FilePlus className="h-3.5 w-3.5" /> Document
        </Button>
        <Button
          variant="secondary"
          size="sm"
          className="h-7 flex-1 text-xs gap-1"
          onClick={() => openNewFolderDialog(null)}
          data-testid="button-create-folder"
        >
          <FolderPlus className="h-3.5 w-3.5" /> Folder
        </Button>
      </div>

      {/* Tree / Search results */}
      <div className="flex-1 overflow-y-auto px-2 py-1 lumen-scroll">
        {search.trim().length > 0 ? (
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted-foreground px-2 py-2">
              Search results
            </div>
            {searchQ.isLoading && <div className="text-xs text-muted-foreground px-2">Searching…</div>}
            {searchQ.data && searchQ.data.length === 0 && (
              <div className="text-xs text-muted-foreground px-2" data-testid="text-search-empty">No matches.</div>
            )}
            {searchQ.data?.map((r) => (
              <div
                key={r.id}
                className="rounded-md py-1.5 px-2 cursor-pointer hover-elevate"
                onClick={() => onSelectDoc(r.id)}
                data-testid={`item-search-${r.id}`}
              >
                <div className="text-sm font-medium truncate">{r.title || "Untitled"}</div>
                <div className="text-[11px] text-muted-foreground truncate">{r.snippet}</div>
              </div>
            ))}
          </div>
        ) : isLoading ? (
          <div className="text-xs text-muted-foreground px-2 py-2">Loading workspace…</div>
        ) : (
          <div className="space-y-0.5">
            {tree.roots.map((r) => renderFolder(r, 0))}
            {tree.orphans.length > 0 && (
              <div className="mt-2">
                <div className="text-[11px] uppercase tracking-wider text-muted-foreground px-2 py-1.5">
                  Loose documents
                </div>
                {tree.orphans.map((d) => renderDoc(d, 0))}
              </div>
            )}
            {tree.roots.length === 0 && tree.orphans.length === 0 && (
              <div className="text-xs text-muted-foreground px-2 py-6 text-center" data-testid="text-empty-workspace">
                Empty workspace. Create a folder or document to get started.
              </div>
            )}
          </div>
        )}
      </div>

      {/* New folder dialog */}
      <Dialog open={!!creatingFolder} onOpenChange={(o) => !o && setCreatingFolder(null)}>
        <DialogContent data-testid="dialog-create-folder">
          <DialogHeader>
            <DialogTitle>
              {creatingFolder?.parentId ? "New subfolder" : "New folder"}
            </DialogTitle>
            <DialogDescription>
              Give your folder a name. You can rename it later.
            </DialogDescription>
          </DialogHeader>
          <Input
            value={creatingFolder?.name ?? ""}
            onChange={(e) =>
              setCreatingFolder((c) => (c ? { ...c, name: e.target.value } : c))
            }
            placeholder="Untitled folder"
            autoFocus
            data-testid="input-new-folder-name"
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitNewFolder();
              }
            }}
          />
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setCreatingFolder(null)}
              data-testid="button-cancel-create-folder"
            >
              Cancel
            </Button>
            <Button onClick={submitNewFolder} data-testid="button-confirm-create-folder">
              Create
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Rename dialog */}
      <Dialog open={!!renaming} onOpenChange={(o) => !o && setRenaming(null)}>
        <DialogContent data-testid="dialog-rename">
          <DialogHeader>
            <DialogTitle>Rename {renaming?.type === "folder" ? "folder" : "document"}</DialogTitle>
          </DialogHeader>
          <Input
            value={renaming?.name ?? ""}
            onChange={(e) => setRenaming((r) => (r ? { ...r, name: e.target.value } : r))}
            data-testid="input-rename-value"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && renaming) {
                if (renaming.type === "folder") renameFolder.mutate({ id: renaming.id, name: renaming.name });
                else renameDoc.mutate({ id: renaming.id, title: renaming.name });
                setRenaming(null);
              }
            }}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenaming(null)} data-testid="button-cancel-rename">Cancel</Button>
            <Button
              onClick={() => {
                if (!renaming) return;
                if (renaming.type === "folder") renameFolder.mutate({ id: renaming.id, name: renaming.name });
                else renameDoc.mutate({ id: renaming.id, title: renaming.name });
                setRenaming(null);
              }}
              data-testid="button-confirm-rename"
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm */}
      <Dialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <DialogContent data-testid="dialog-confirm-delete">
          <DialogHeader>
            <DialogTitle>Delete {confirmDelete?.type === "folder" ? "folder" : "document"}?</DialogTitle>
            <DialogDescription>
              {confirmDelete?.type === "folder"
                ? `"${confirmDelete?.name}" and all of its contents will be permanently removed.`
                : `"${confirmDelete?.name}" will be permanently removed.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setConfirmDelete(null)} data-testid="button-cancel-delete">Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (!confirmDelete) return;
                if (confirmDelete.type === "folder") deleteFolder.mutate(confirmDelete.id);
                else deleteDoc.mutate(confirmDelete.id);
                setConfirmDelete(null);
              }}
              data-testid="button-confirm-delete"
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
