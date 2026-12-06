import { createContext, useContext } from 'react';

import type { ProgramScope } from '../schema/types';

export const TabContext = createContext<ProgramScope>('voice');

export const useTab = () => useContext(TabContext);
