import { useRef } from 'react';
import {
  INITIAL_STICKY_QUERY_MEMORY,
  reduceStickyQueryState,
  type QueryStateInput,
  type StickyQueryMemory,
  type StickyQuerySnapshot,
} from './queryState';

/**
 * Hook dla ekranów (T14–T19): utrzymuje ErrorState w trakcie automatycznych
 * i ręcznych ponowień, gdy zapytanie nie ma jeszcze żadnych danych.
 */
export function useStickyQueryState<TData>(
  input: QueryStateInput<TData>,
): StickyQuerySnapshot<TData> {
  const memoryRef = useRef<StickyQueryMemory>(INITIAL_STICKY_QUERY_MEMORY);
  const { memory, snapshot } = reduceStickyQueryState(memoryRef.current, input);
  memoryRef.current = memory;
  return snapshot;
}
