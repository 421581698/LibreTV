'use client';
import { createContext } from 'react';

/** undefined: normal existing image path; false: seeded public HTML awaits
 * local preference hydration; true: seed and actual settings are available. */
export const SeededArtworkReadyContext=createContext<boolean|undefined>(undefined);
