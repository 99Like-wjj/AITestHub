import { queryPageSizes } from '../../../packages/contracts/src/query-pagination';

// Ant Table owns the current page and size for complete, in-memory row sets.
export function nightTablePagination(total: number) {
  const minimum = queryPageSizes[0];
  if (total <= minimum) return false;
  return {
    defaultPageSize: minimum,
    pageSizeOptions: [...queryPageSizes],
    showSizeChanger: true,
    showQuickJumper: true,
  };
}
