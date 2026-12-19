import { QuoteArchivePanel } from './QuoteArchivePanel.tsx';
import type { StockItem } from '../lib/types.ts';

interface ArchiveTabProps {
  stocks: StockItem[];
  refreshSignal: number;
  onRefreshStocks: () => Promise<void>;
  onToast: (type: 'success' | 'error' | 'warning', text: string) => void;
}

export function ArchiveTab({
  stocks,
  refreshSignal,
  onRefreshStocks,
  onToast,
}: ArchiveTabProps) {
  return (
    <QuoteArchivePanel
      stocks={stocks}
      refreshSignal={refreshSignal}
      onRefreshStocks={onRefreshStocks}
      onToast={onToast}
    />
  );
}
