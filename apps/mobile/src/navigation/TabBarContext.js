import { createContext, useContext } from 'react';

// True while the bottom bar is on screen. A screen then leaves the bottom safe-area gap to the bar instead of adding it twice.
export const TabBarContext = createContext(false);
export const useTabBarShown = () => useContext(TabBarContext);
