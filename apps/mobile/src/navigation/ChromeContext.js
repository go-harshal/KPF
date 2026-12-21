import { createContext, useContext } from 'react';

// True while the persistent header is on screen. Pages then leave the top safe-area gap to the header and skip their own logo row.
export const HeaderShownContext = createContext(false);
export const useHeaderShown = () => useContext(HeaderShownContext);
