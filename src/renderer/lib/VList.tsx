import { forwardRef, type ReactNode, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface VListHandle {
  scrollTo(index: number): void;
  pageSize(): number;
  element(): HTMLDivElement | null;
}

interface Props {
  count: number;
  rowHeight: number;
  row: (index: number) => ReactNode;
  className?: string;
  /** Content width, for lists that scroll sideways. */
  width?: number;
  onScroll?: (top: number, left: number) => void;
}

/** A list that only builds the rows on screen, so a folder with 100,000 files stays quick. */
export const VList = forwardRef<VListHandle, Props>(function VList({ count, rowHeight, row, className, width, onScroll }, ref) {
  const el = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(400);

  useEffect(() => {
    const node = el.current!;
    const ro = new ResizeObserver(() => setHeight(node.clientHeight));
    ro.observe(node);
    setHeight(node.clientHeight);
    return () => ro.disconnect();
  }, []);

  useImperativeHandle(ref, () => ({
    scrollTo(index) {
      const node = el.current;
      if (!node) return;
      const y = index * rowHeight;
      if (y < node.scrollTop) node.scrollTop = y;
      else if (y + rowHeight > node.scrollTop + node.clientHeight) node.scrollTop = y + rowHeight - node.clientHeight;
    },
    pageSize: () => Math.max(1, Math.floor((el.current?.clientHeight ?? 400) / rowHeight) - 1),
    element: () => el.current,
  }));

  // Scrolling runs ahead of drawing, so a screenful of rows is kept ready above and below. Without it a fast
  // scroll shows empty space until the rows catch up.
  const spare = Math.max(30, Math.ceil(height / rowHeight));
  const first = Math.max(0, Math.floor(top / rowHeight) - spare);
  const last = Math.min(count, Math.ceil((top + height) / rowHeight) + spare);
  const rows: ReactNode[] = [];
  for (let i = first; i < last; i++) rows.push(row(i));
  return (
    <div
      ref={el}
      className={`vlist ${className ?? ''}`}
      onScroll={(e) => {
        setTop(e.currentTarget.scrollTop);
        onScroll?.(e.currentTarget.scrollTop, e.currentTarget.scrollLeft);
      }}
    >
      <div style={{ height: count * rowHeight, width, position: 'relative' }}>
        <div style={{ position: 'absolute', top: first * rowHeight, left: 0, right: 0 }}>{rows}</div>
      </div>
    </div>
  );
});
