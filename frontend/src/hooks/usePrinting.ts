import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

/**
 * True while the browser is preparing a print (Ctrl+P or the Print button). Screens use it to
 * render every row instead of the current page, so the printout holds the whole report.
 * flushSync makes React finish rendering before the browser lays the page out for printing.
 */
export function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => flushSync(() => setPrinting(true));
    const after = () => setPrinting(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);
  return printing;
}
