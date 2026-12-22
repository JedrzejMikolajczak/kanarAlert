import type { Query, QueryClient } from '@tanstack/react-query';

export const USER_DEPENDENT_QUERY_PREFIXES = ['auth', 'incidents', 'incident'] as const;

export function isUserDependentQuery(query: Query): boolean {
  if (query.meta?.userScoped === true) {
    return true;
  }
  const head = query.queryKey[0];
  if (typeof head !== 'string') {
    return false;
  }
  return (USER_DEPENDENT_QUERY_PREFIXES as readonly string[]).includes(head);
}

/**
 * Czyści dane zależne od zalogowanego konta (np. myVote, isMine, profil) z pamięci TanStack Query.
 * Nieaktywne zapytania są usuwane z cache, a aktywne resetowane i pobierane ponownie.
 */
export function clearUserDependentQueries(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: isUserDependentQuery,
    type: 'inactive',
  });
  void queryClient.resetQueries({
    predicate: isUserDependentQuery,
    type: 'active',
  });
}
