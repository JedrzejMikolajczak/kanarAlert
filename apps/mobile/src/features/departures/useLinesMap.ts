import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LineSummary } from '@kanaralert/shared';
import { useApi } from '../../api';

export const LINES_QUERY_KEY = ['lines'] as const;

export function useLinesMap(): ReadonlyMap<string, LineSummary> {
  const { client } = useApi();

  const query = useQuery({
    queryKey: LINES_QUERY_KEY,
    queryFn: () => client.getLines(),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
  });

  return useMemo(() => {
    const map = new Map<string, LineSummary>();
    if (!query.data) {
      return map;
    }
    for (const line of query.data.lines) {
      map.set(line.line, line);
    }
    return map;
  }, [query.data]);
}
