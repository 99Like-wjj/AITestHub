import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { api, describeError } from './api';

export function usePersonalList<
  State extends string,
  Result extends { total: number },
>(path: string, schema: z.ZodType<Result>, initialState: State) {
  const [query, setQuery] = useState({
    state: initialState,
    page: 1,
    pageSize: 20,
  });
  const [revision, setRevision] = useState(0);
  const [read, setRead] = useState<{ query: typeof query; result: Result }>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      state: query.state,
      page: String(query.page),
      pageSize: String(query.pageSize),
    });
    setLoading(true);
    setError(undefined);
    void api(`${path}?${params}`, { signal: controller.signal }, schema)
      .then((result) => {
        if (controller.signal.aborted) return;
        const lastPage = Math.max(1, Math.ceil(result.total / query.pageSize));
        if (query.page > lastPage) {
          setQuery((current) =>
            current === query ? { ...current, page: lastPage } : current,
          );
          return;
        }
        setRead({ query, result });
        setLoading(false);
      })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setError(describeError(failure));
        setLoading(false);
      });
    return () => controller.abort();
  }, [path, schema, query, revision]);

  const result = read?.query === query ? read.result : undefined;
  return {
    ...query,
    result,
    total: read?.query.state === query.state ? read.result.total : 0,
    loading,
    error,
    setPage: (page: number, pageSize: number) => {
      setQuery((current) => ({ ...current, page, pageSize }));
    },
    setState: (state: State) => {
      setQuery((current) => ({ ...current, page: 1, state }));
    },
    refresh: () => setRevision((current) => current + 1),
  };
}
