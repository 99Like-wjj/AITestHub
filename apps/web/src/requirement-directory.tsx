import { Button, Drawer } from 'antd';
import { FolderOutlined } from '@ant-design/icons';
import { createContext, useEffect, useState, type ReactNode } from 'react';
import { FilterSearch } from './result-list';
import { FilterToggle } from './filter-toggle';
import './requirement-directory.css';

export const DirectorySelectionContext = createContext<(() => void) | null>(
  null,
);

export function RequirementDirectory({
  title = '需求目录',
  archiveLabel = '显示已归档需求',
  action,
  filters,
  includeArchived,
  onIncludeArchivedChange,
  archiveDisabled,
  search,
  onSearchChange,
  searchPlaceholder,
  children,
}: {
  title?: string;
  archiveLabel?: string;
  action?: ReactNode;
  filters?: ReactNode;
  includeArchived?: boolean;
  onIncludeArchivedChange?: (value: boolean) => void;
  archiveDisabled?: boolean;
  search: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder: string;
  children: ReactNode;
}) {
  const [narrow, setNarrow] = useState(
    () => window.matchMedia('(max-width: 900px)').matches,
  );
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const viewport = window.matchMedia('(max-width: 900px)');
    const resize = () => {
      setNarrow(viewport.matches);
      if (!viewport.matches) setOpen(false);
    };
    viewport.addEventListener('change', resize);
    return () => viewport.removeEventListener('change', resize);
  }, []);

  const content = (
    <>
      <div className="requirement-directory-header">
        {(!narrow || action) && (
          <div className="requirement-directory-heading">
            {!narrow && <h2>{title}</h2>}
            {action}
          </div>
        )}
        <FilterSearch
          label={`搜索${title}`}
          placeholder={searchPlaceholder}
          value={search}
          onChange={onSearchChange}
        />
        {(onIncludeArchivedChange || filters) && (
          <div className="requirement-directory-filters">
            {onIncludeArchivedChange && (
              <FilterToggle
                label={archiveLabel}
                checked={includeArchived ?? false}
                onChange={onIncludeArchivedChange}
                disabled={archiveDisabled ?? false}
              />
            )}
            {filters}
          </div>
        )}
      </div>
      <div className="requirement-directory-content">{children}</div>
    </>
  );

  if (!narrow)
    return (
      <aside className="asset-tree requirement-directory" aria-label={title}>
        {content}
      </aside>
    );
  return (
    <div className="requirement-directory-trigger">
      <Button
        icon={<FolderOutlined />}
        aria-label={title}
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        {title}
      </Button>
      <Drawer
        placement="left"
        title={title}
        open={open}
        onClose={() => setOpen(false)}
        width="min(360px, 94vw)"
        destroyOnHidden
        className="requirement-directory-drawer"
      >
        <DirectorySelectionContext.Provider value={() => setOpen(false)}>
          <div className="requirement-directory">{content}</div>
        </DirectorySelectionContext.Provider>
      </Drawer>
    </div>
  );
}
