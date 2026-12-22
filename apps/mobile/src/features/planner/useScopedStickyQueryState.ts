import { useRef } from 'react';
import type { QueryStateInput, StickyQuerySnapshot } from '../../api/queryState';
import {
  INITIAL_SCOPED_STICKY_MEMORY,
  reduceScopedStickyQueryState,
  type ScopedStickyQueryMemory,
} from './plannerQueryState';

export function useScopedStickyQueryState<TData>(
  scopeKey: number,
  input: QueryStateInput<TData>,
): StickyQuerySnapshot<TData> {
  const memoryRef = useRef<ScopedStickyQueryMemory>(INITIAL_SCOPED_STICKY_MEMORY);
  const { memory, snapshot } = reduceScopedStickyQueryState(memoryRef.current, scopeKey, input);
  memoryRef.current = memory;
  return snapshot;
}
