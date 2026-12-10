import type {
  RequestListItem,
  RequestListSelection,
} from '../models/request-list';

export interface RequestListReader {
  list(selection: RequestListSelection): Promise<{
    readonly data: readonly RequestListItem[];
    readonly total: number;
  }>;
}
